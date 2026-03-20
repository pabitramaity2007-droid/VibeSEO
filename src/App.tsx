import React, { useState, useEffect, createContext, useContext, useCallback, useRef } from 'react';
import { 
  auth, db, googleProvider, signInWithPopup, signOut, onAuthStateChanged, 
  collection, doc, setDoc, getDoc, getDocs, query, where, onSnapshot, 
  addDoc, updateDoc, deleteDoc, serverTimestamp, User 
} from './firebase';
import { analyzeSEO, generateSuggestions, generateMasteryRoadmap, generateKeywords, analyzeCompetitor, analyzeCompetitorContent, getRegionalTrends } from './services/geminiService';
import Joyride, { Step } from 'react-joyride';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell 
} from 'recharts';
import { 
  Search, TrendingUp, Target, History, LogOut, 
  Youtube, Instagram, Globe, CheckCircle2, 
  AlertCircle, Loader2, Plus, Trash2, ExternalLink,
  ChevronRight, Sparkles, BarChart3, Zap,
  Award, Map, Flag, Lock, Play, Users, Info
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import ErrorBoundary from './components/ErrorBoundary';

// --- Utility ---
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Tooltip Component ---
function ScoreTooltip({ text }: { text: string }) {
  return (
    <div className="group relative inline-block ml-1">
      <Info size={12} className="text-zinc-400 hover:text-indigo-600 cursor-help transition-colors" />
      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-48 p-2 bg-zinc-900 text-white text-[10px] rounded-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-50 shadow-xl border border-white/10">
        <div className="relative z-10">
          {text}
        </div>
        <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-zinc-900" />
      </div>
    </div>
  );
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// --- Types ---
interface SEOAnalysis {
  id: string;
  uid: string;
  platform: 'youtube' | 'instagram';
  contentType: 'channel' | 'video';
  url: string;
  niche: string;
  targetAudience: string;
  region: string;
  culture: string;
  language: string;
  competitorAnalysis?: boolean;
  audienceSentiment?: boolean;
  analysis: string;
  score: number;
  auditData: {
    metadata: number;
    engagement: number;
    globalReach: number;
  };
  suggestions: string[];
  createdAt: any;
}

interface Goal {
  id: string;
  uid: string;
  title: string;
  targetPlatform: 'youtube' | 'instagram' | 'both';
  status: 'active' | 'completed';
  createdAt: any;
}

interface RoadmapStep {
  id: string;
  title: string;
  description: string;
  status: 'locked' | 'active' | 'completed';
  order: number;
}

interface UserJourney {
  id: string;
  uid: string;
  platform: 'youtube' | 'instagram' | 'both';
  currentLevel: 'beginner' | 'intermediate' | 'advanced' | 'master';
  roadmap: RoadmapStep[];
  updatedAt: any;
}

interface KeywordResearch {
  id: string;
  uid: string;
  niche: string;
  region: string;
  language: string;
  keywords: {
    term: string;
    volume: 'Low' | 'Medium' | 'High' | 'Very High';
    competition: 'Low' | 'Medium' | 'High';
    trend: 'Rising' | 'Stable' | 'Declining';
  }[];
  createdAt: any;
}

interface Competitor {
  id: string;
  uid: string;
  platform: 'youtube' | 'instagram';
  handle: string;
  url: string;
  lastAnalysis?: string;
  strategyInsights?: string[];
  performanceScore?: number;
  contentUrl?: string;
  contentAnalysis?: string;
  contentOptimizationSuggestions?: string[];
  contentPerformanceScore?: number;
  updatedAt?: any;
  createdAt: any;
}

interface DbUser {
  uid: string;
  email: string;
  displayName: string | null;
  photoURL: string | null;
  vibeCoins: number;
  createdAt: any;
}

// --- Context ---
interface AuthContextType {
  user: User | null;
  dbUser: DbUser | null;
  loading: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  deductCoins: (amount: number) => Promise<boolean>;
  addCoins: (amount: number) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [dbUser, setDbUser] = useState<DbUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubscribeUserDoc: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (u) => {
      if (u) {
        // Sync user to Firestore
        const userRef = doc(db, 'users', u.uid);
        try {
          const userSnap = await getDoc(userRef);
          if (!userSnap.exists()) {
            await setDoc(userRef, {
              uid: u.uid,
              email: u.email,
              displayName: u.displayName,
              photoURL: u.photoURL,
              vibeCoins: 100, // Starting bonus
              createdAt: serverTimestamp()
            });
          }
          
          // Listen for real-time updates to user doc (coins, etc)
          unsubscribeUserDoc = onSnapshot(userRef, (doc) => {
            if (doc.exists()) {
              setDbUser(doc.data() as DbUser);
            }
          });
        } catch (err) {
          console.error("Error syncing user:", err);
        }
      } else {
        setDbUser(null);
        if (unsubscribeUserDoc) unsubscribeUserDoc();
      }
      setUser(u);
      setLoading(false);
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeUserDoc) unsubscribeUserDoc();
    };
  }, []);

  const login = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error("Login error:", err);
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error("Logout error:", err);
    }
  };

  const deductCoins = async (amount: number) => {
    if (!user || !dbUser) return false;
    if (dbUser.vibeCoins < amount) return false;

    const userRef = doc(db, 'users', user.uid);
    try {
      await updateDoc(userRef, {
        vibeCoins: dbUser.vibeCoins - amount
      });
      return true;
    } catch (err) {
      console.error("Error deducting coins:", err);
      return false;
    }
  };

  const addCoins = async (amount: number) => {
    if (!user || !dbUser) return;
    const userRef = doc(db, 'users', user.uid);
    try {
      await updateDoc(userRef, {
        vibeCoins: (dbUser.vibeCoins || 0) + amount
      });
    } catch (err) {
      console.error("Error adding coins:", err);
    }
  };

  return (
    <AuthContext.Provider value={{ user, dbUser, loading, login, logout, deductCoins, addCoins }}>
      {children}
    </AuthContext.Provider>
  );
}

const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};

// --- Components ---

// --- Buy Coins Modal ---
function BuyCoinsModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { addCoins } = useAuth();
  const [isProcessing, setIsProcessing] = useState(false);

  const handlePurchase = async () => {
    setIsProcessing(true);
    // Simulate payment processing
    await new Promise(resolve => setTimeout(resolve, 1500));
    await addCoins(300);
    setIsProcessing(false);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-zinc-900 border border-white/10 rounded-2xl p-6 w-full max-w-md shadow-2xl"
          >
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center">
                  <Zap size={20} className="text-amber-500" />
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white">Get Vibe Coins</h3>
                  <p className="text-zinc-400 text-sm">Fuel your SEO growth</p>
                </div>
              </div>
              <button onClick={onClose} className="text-zinc-500 hover:text-white transition-colors">
                <Plus size={24} className="rotate-45" />
              </button>
            </div>

            <div className="space-y-4 mb-8">
              <div className="bg-white/5 border border-white/10 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-white font-bold text-lg">300 Vibe Coins</div>
                  <div className="text-zinc-400 text-sm">Best value for creators</div>
                </div>
                <div className="text-2xl font-bold text-white">₹9.99</div>
              </div>
              
              <div className="text-zinc-500 text-xs px-2">
                * Each SEO analysis, keyword research, or tool use costs 50 vibe coins.
              </div>
            </div>

            <button
              onClick={handlePurchase}
              disabled={isProcessing}
              className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20"
            >
              {isProcessing ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Zap size={20} fill="currentColor" />
                  Buy Now for ₹9.99
                </>
              )}
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

// --- Coin Balance Component ---
function CoinBalance() {
  const { dbUser } = useAuth();
  const [isModalOpen, setIsModalOpen] = useState(false);

  return (
    <>
      <button 
        onClick={() => setIsModalOpen(true)}
        className="flex items-center gap-2 px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 rounded-full transition-all group"
      >
        <Zap size={14} className="text-amber-500 group-hover:scale-110 transition-transform" fill="currentColor" />
        <span className="text-amber-500 font-bold text-sm">{dbUser?.vibeCoins || 0}</span>
        <Plus size={12} className="text-amber-500/50" />
      </button>
      <BuyCoinsModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </>
  );
}
function OnboardingTour() {
  const [run, setRun] = useState(false);

  useEffect(() => {
    const hasSeenTour = localStorage.getItem('hyperfocus_tour_seen');
    if (!hasSeenTour) {
      setRun(true);
    }
  }, []);

  const handleJoyrideCallback = (data: any) => {
    const { status } = data;
    if (['finished', 'skipped'].includes(status)) {
      localStorage.setItem('hyperfocus_tour_seen', 'true');
      setRun(false);
    }
  };

  const steps: Step[] = [
    {
      target: 'body',
      placement: 'center',
      title: 'Welcome to Vibeseo! 🇮🇳',
      content: 'Your AI-powered SEO companion specialized for the Indian creator economy. Use Vibe Coins to fuel your growth and scale your reach.',
      disableBeacon: true,
    },
    {
      target: '.tour-dashboard',
      title: 'Command Center',
      content: 'Overview of global trends and quick AI-generated SEO tips for your niche.',
    },
    {
      target: '.tour-journey',
      title: 'Mastery Journey',
      content: 'An AI-controlled roadmap that takes you from beginner to SEO master. Perfect for scaling your Desi audience with actionable steps.',
    },
    {
      target: '.tour-keywords',
      title: 'Keyword Research',
      content: 'Find high-volume Indian keywords in regional languages like Hindi, Tamil, or Hinglish. Beat the competition with regional insights.',
    },
    {
      target: '.tour-competitors',
      title: 'Competitor Tracking',
      content: 'Track up to 5 competitors. Analyze their content strategy and performance to stay ahead in the Indian market.',
    },
    {
      target: '.tour-analysis',
      title: 'Hyperactive SEO Engine',
      content: 'Audit your YouTube and Instagram content. Get worldwide optimization strategies tailored for Indian pop culture and trends.',
    },
    {
      target: '.tour-goals',
      title: 'Reach Goals',
      content: 'Set and track your growth targets. Stay focused on reaching your next 10k or 100k followers.',
    },
  ];

  return (
    <Joyride
      steps={steps}
      run={run}
      continuous
      showProgress
      showSkipButton
      callback={handleJoyrideCallback}
      styles={{
        options: {
          primaryColor: '#4f46e5',
          zIndex: 1000,
        },
        tooltipContainer: {
          textAlign: 'left',
        },
        buttonNext: {
          borderRadius: '12px',
          fontWeight: 'bold',
          padding: '10px 20px',
        },
        buttonBack: {
          fontWeight: 'bold',
          marginRight: '10px',
        },
        buttonSkip: {
          fontWeight: 'bold',
          color: '#9ca3af',
        }
      }}
    />
  );
}

function Sidebar({ activeTab, setActiveTab }: { activeTab: string, setActiveTab: (tab: string) => void }) {
  const { logout } = useAuth();
  
  const menuItems = [
    { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
    { id: 'journey', label: 'Mastery Journey', icon: Award },
    { id: 'keywords', label: 'Keyword Research', icon: Search },
    { id: 'competitors', label: 'Competitors', icon: Users },
    { id: 'analysis', label: 'SEO Engine', icon: Zap },
    { id: 'goals', label: 'Reach Goals', icon: Target },
    { id: 'history', label: 'History', icon: History },
  ];

  return (
    <aside className="fixed left-0 top-0 bottom-0 w-64 bg-zinc-900 text-zinc-400 border-r border-white/5 z-50 hidden lg:flex flex-col">
      <div className="p-6 flex items-center gap-3">
        <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white">
          <Zap size={20} fill="currentColor" />
        </div>
        <span className="text-lg font-black text-white tracking-tight">Vibeseo</span>
      </div>
      
      <nav className="flex-1 px-4 py-6 space-y-2">
        {menuItems.map((item) => (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={cn(
              "w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all",
              `tour-${item.id}`,
              activeTab === item.id 
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-900/20" 
                : "hover:bg-white/5 hover:text-white"
            )}
          >
            <item.icon size={18} />
            {item.label}
          </button>
        ))}
      </nav>

      <div className="p-4 border-t border-white/5">
        <button 
          onClick={logout}
          className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold hover:bg-red-500/10 hover:text-red-500 transition-all"
        >
          <LogOut size={18} />
          Sign Out
        </button>
      </div>
    </aside>
  );
}

function MobileNav({ activeTab, setActiveTab }: { activeTab: string, setActiveTab: (tab: string) => void }) {
  const menuItems = [
    { id: 'dashboard', icon: BarChart3 },
    { id: 'journey', icon: Award },
    { id: 'keywords', icon: Search },
    { id: 'competitors', icon: Users },
    { id: 'analysis', icon: Zap },
    { id: 'goals', icon: Target },
    { id: 'history', icon: History },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-zinc-200 px-6 py-3 flex items-center justify-between lg:hidden z-50">
      {menuItems.map((item) => (
        <button
          key={item.id}
          onClick={() => setActiveTab(item.id)}
          className={cn(
            "p-2 rounded-xl transition-all",
            activeTab === item.id ? "bg-indigo-600 text-white" : "text-zinc-400"
          )}
        >
          <item.icon size={24} />
        </button>
      ))}
    </nav>
  );
}

function Navbar() {
  const { user } = useAuth();
  return (
    <header className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-zinc-200 px-6 py-4 flex items-center justify-between lg:ml-64">
      <div className="flex items-center gap-2 lg:hidden">
        <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white">
          <Zap size={18} fill="currentColor" />
        </div>
        <h1 className="text-lg font-bold tracking-tight text-zinc-900">Vibeseo</h1>
      </div>
      <div className="hidden lg:block">
        <p className="text-sm text-zinc-500">Welcome back, <span className="font-bold text-zinc-900">{user?.displayName}</span></p>
      </div>
      {user && (
        <div className="flex items-center gap-3">
          <CoinBalance />
          <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-100 rounded-full border border-zinc-200">
            <img src={user.photoURL || ''} alt="" className="w-6 h-6 rounded-full" />
            <span className="text-xs font-bold text-zinc-700 hidden sm:inline">{user.displayName}</span>
          </div>
        </div>
      )}
    </header>
  );
}

function AuditScoreCard({ score, auditData, region }: { score: number, auditData: SEOAnalysis['auditData'], region?: string }) {
  const isIndia = region?.toLowerCase().includes('india');
  const tooltipText = "This score is calculated based on metadata quality, engagement metrics, keyword optimization, and audience sentiment analysis.";
  
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
      <div className="bg-white p-4 rounded-2xl border border-zinc-200 shadow-sm flex flex-col items-center justify-center text-center">
        <div className="flex items-center justify-center mb-1">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">Overall Score</span>
          <ScoreTooltip text={tooltipText} />
        </div>
        <div className={cn(
          "text-3xl font-black",
          score >= 80 ? "text-emerald-500" : score >= 50 ? "text-amber-500" : "text-red-500"
        )}>
          {score}%
        </div>
      </div>
      <div className="bg-white p-4 rounded-2xl border border-zinc-200 shadow-sm flex flex-col items-center justify-center text-center">
        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-1">Metadata</span>
        <div className="text-xl font-bold text-zinc-900">{auditData.metadata}%</div>
        <div className="w-full h-1 bg-zinc-100 rounded-full mt-2 overflow-hidden">
          <div className="h-full bg-indigo-500" style={{ width: `${auditData.metadata}%` }} />
        </div>
      </div>
      <div className="bg-white p-4 rounded-2xl border border-zinc-200 shadow-sm flex flex-col items-center justify-center text-center">
        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-1">Engagement</span>
        <div className="text-xl font-bold text-zinc-900">{auditData.engagement}%</div>
        <div className="w-full h-1 bg-zinc-100 rounded-full mt-2 overflow-hidden">
          <div className="h-full bg-emerald-500" style={{ width: `${auditData.engagement}%` }} />
        </div>
      </div>
      <div className="bg-white p-4 rounded-2xl border border-zinc-200 shadow-sm flex flex-col items-center justify-center text-center">
        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-1">
          {isIndia ? "Desi Viral Potential" : "Global Reach"}
        </span>
        <div className="text-xl font-bold text-zinc-900">{auditData.globalReach}%</div>
        <div className="w-full h-1 bg-zinc-100 rounded-full mt-2 overflow-hidden">
          <div className="h-full bg-amber-500" style={{ width: `${auditData.globalReach}%` }} />
        </div>
      </div>
    </div>
  );
}

function AnalysisTool() {
  const { user, deductCoins } = useAuth();
  const [url, setUrl] = useState('');
  const [platform, setPlatform] = useState<'youtube' | 'instagram'>('youtube');
  const [contentType, setContentType] = useState<'channel' | 'video'>('video');
  const [niche, setNiche] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [region, setRegion] = useState('India');
  const [language, setLanguage] = useState('Hinglish');
  const [culture, setCulture] = useState('Indian Pop Culture');
  const [competitorAnalysis, setCompetitorAnalysis] = useState(false);
  const [audienceSentiment, setAudienceSentiment] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleAnalyze = async () => {
    if (!url || !user) return;
    setError(null);
    
    // Check and deduct coins
    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to run a total SEO audit.");
      return;
    }

    setAnalyzing(true);
    setResult(null);
    try {
      const filters = { niche, targetAudience, region, culture, language, competitorAnalysis, audienceSentiment };
      const data = await analyzeSEO(platform, url, contentType, filters);
      setResult(data);
      
      // Save to Firestore
      const path = 'analyses';
      try {
        await addDoc(collection(db, path), {
          uid: user.uid,
          platform,
          contentType,
          url,
          niche,
          targetAudience,
          region,
          culture,
          language,
          competitorAnalysis,
          audienceSentiment,
          analysis: data.analysisMarkdown,
          score: data.score,
          auditData: data.auditData,
          suggestions: data.suggestions,
          createdAt: serverTimestamp()
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    } catch (err) {
      console.error("Analysis failed:", err);
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-zinc-100 bg-zinc-50/50">
          <h2 className="text-lg font-bold text-zinc-900 flex items-center gap-2">
            <Sparkles className="text-indigo-600" size={20} />
            Hyperactive SEO Engine & Audit
          </h2>
          <p className="text-sm text-zinc-500 mt-1">Paste your link and get a total SEO audit with worldwide optimization strategies.</p>
        </div>
        <div className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="flex-1 space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Content Link</label>
              <div className="relative">
                <input 
                  type="text" 
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={platform === 'youtube' 
                    ? (contentType === 'video' ? "https://youtube.com/watch?v=..." : "https://youtube.com/@channel")
                    : (contentType === 'video' ? "https://instagram.com/p/..." : "https://instagram.com/username")
                  }
                  className="w-full pl-10 pr-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all outline-none"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
              </div>
            </div>
            <div className="sm:w-48 space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Platform</label>
              <div className="flex p-1 bg-zinc-100 rounded-xl border border-zinc-200">
                <button 
                  onClick={() => setPlatform('youtube')}
                  className={cn(
                    "flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-bold transition-all",
                    platform === 'youtube' ? "bg-white text-red-600 shadow-sm" : "text-zinc-500 hover:text-zinc-700"
                  )}
                >
                  <Youtube size={16} /> YT
                </button>
                <button 
                  onClick={() => setPlatform('instagram')}
                  className={cn(
                    "flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-bold transition-all",
                    platform === 'instagram' ? "bg-white text-pink-600 shadow-sm" : "text-zinc-500 hover:text-zinc-700"
                  )}
                >
                  <Instagram size={16} /> IG
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Content Type</label>
            <div className="flex gap-4">
              <button 
                onClick={() => setContentType('video')}
                className={cn(
                  "flex-1 py-3 rounded-xl border-2 font-bold transition-all flex items-center justify-center gap-2",
                  contentType === 'video' ? "bg-indigo-50 border-indigo-600 text-indigo-600" : "bg-white border-zinc-200 text-zinc-500 hover:border-zinc-300"
                )}
              >
                {platform === 'youtube' ? 'Video SEO' : 'Post/Reel SEO'}
              </button>
              <button 
                onClick={() => setContentType('channel')}
                className={cn(
                  "flex-1 py-3 rounded-xl border-2 font-bold transition-all flex items-center justify-center gap-2",
                  contentType === 'channel' ? "bg-indigo-50 border-indigo-600 text-indigo-600" : "bg-white border-zinc-200 text-zinc-500 hover:border-zinc-300"
                )}
              >
                {platform === 'youtube' ? 'Channel SEO' : 'Profile SEO'}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Popular Indian Niches</label>
            <div className="flex flex-wrap gap-2">
              {['Bollywood', 'Cricket', 'Desi Food', 'Spiritual', 'Tech in Hindi', 'Comedy'].map((n) => (
                <button
                  key={n}
                  onClick={() => setNiche(n)}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-xs font-bold border transition-all",
                    niche === n ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-zinc-200 text-zinc-500 hover:border-indigo-400"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-zinc-100">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Niche / Category</label>
              <input 
                type="text" 
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                placeholder="e.g. Tech, Gaming, Desi Cooking"
                className="w-full px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Target Audience</label>
              <input 
                type="text" 
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                placeholder="e.g. Indian Gen Z, Rural Audience"
                className="w-full px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Region</label>
              <select 
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              >
                <option value="India">India (All Regions)</option>
                <option value="North India (Delhi, Punjab, UP)">North India (Delhi, Punjab, UP)</option>
                <option value="South India (TN, Kerala, Karnataka, AP)">South India (TN, Kerala, Karnataka, AP)</option>
                <option value="West India (Maharashtra, Gujarat, Rajasthan)">West India (Maharashtra, Gujarat, Rajasthan)</option>
                <option value="East India (WB, Odisha, Bihar, NE)">East India (WB, Odisha, Bihar, NE)</option>
                <option value="Global / NRI">Global / NRI</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Primary Language</label>
              <input 
                type="text" 
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="e.g. Hinglish, Hindi, Tamil"
                className="w-full px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-zinc-100">
            <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Advanced Analysis Options</label>
            <div className="flex flex-col sm:flex-row gap-6">
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className={cn(
                  "w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all",
                  competitorAnalysis ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-zinc-200 group-hover:border-indigo-400"
                )}>
                  <input 
                    type="checkbox" 
                    className="hidden" 
                    checked={competitorAnalysis}
                    onChange={(e) => setCompetitorAnalysis(e.target.checked)}
                  />
                  {competitorAnalysis && <CheckCircle2 size={16} />}
                </div>
                <span className="text-sm font-bold text-zinc-700">Include Competitor Analysis</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className={cn(
                  "w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-all",
                  audienceSentiment ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-zinc-200 group-hover:border-indigo-400"
                )}>
                  <input 
                    type="checkbox" 
                    className="hidden" 
                    checked={audienceSentiment}
                    onChange={(e) => setAudienceSentiment(e.target.checked)}
                  />
                  {audienceSentiment && <CheckCircle2 size={16} />}
                </div>
                <span className="text-sm font-bold text-zinc-700">Audience Sentiment Analysis</span>
              </label>
            </div>
          </div>

          <button 
            onClick={handleAnalyze}
            disabled={analyzing || !url}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-300 text-white font-bold rounded-xl shadow-lg shadow-indigo-200 transition-all flex items-center justify-center gap-2"
          >
            {analyzing ? <Loader2 className="animate-spin" size={20} /> : <Zap size={20} />}
            {analyzing ? "Auditing Worldwide Data..." : "Run Total SEO Audit (50 Coins)"}
          </button>
          {error && (
            <div className="mt-4 p-4 bg-red-50 border border-red-100 rounded-xl flex items-center gap-3 text-red-600 text-sm font-medium">
              <AlertCircle size={18} />
              {error}
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {result && (
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            <AuditScoreCard score={result.score} auditData={result.auditData} region={region} />
            
            <div className="flex flex-wrap gap-2 mb-4">
              <div className="px-3 py-1 bg-zinc-100 rounded-full text-[10px] font-black uppercase tracking-tighter text-zinc-500 border border-zinc-200">
                Niche: {niche || 'General'}
              </div>
              <div className="px-3 py-1 bg-zinc-100 rounded-full text-[10px] font-black uppercase tracking-tighter text-zinc-500 border border-zinc-200">
                Audience: {targetAudience || 'General'}
              </div>
              <div className="px-3 py-1 bg-zinc-100 rounded-full text-[10px] font-black uppercase tracking-tighter text-zinc-500 border border-zinc-200">
                Region: {region}
              </div>
              <div className="px-3 py-1 bg-zinc-100 rounded-full text-[10px] font-black uppercase tracking-tighter text-zinc-500 border border-zinc-200">
                Language: {language}
              </div>
            </div>

            <div className="bg-white p-6 border border-zinc-200 rounded-2xl shadow-sm prose prose-indigo max-w-none">
              <div className="flex items-center justify-between mb-4 not-prose">
                <h3 className="text-indigo-900 font-bold flex items-center gap-2">
                  <BarChart3 size={20} />
                  Total Audit Report
                </h3>
                <button 
                  onClick={() => setResult(null)}
                  className="text-indigo-400 hover:text-indigo-600 transition-colors"
                >
                  Clear
                </button>
              </div>
              <ReactMarkdown>{result.analysisMarkdown}</ReactMarkdown>
            </div>

            <div className="bg-indigo-900 text-white p-6 rounded-2xl shadow-xl">
              <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
                <Zap size={20} className="text-indigo-400" />
                Immediate Action Checklist
              </h3>
              <div className="space-y-3">
                {result.suggestions.map((s: string, i: number) => (
                  <div key={i} className="flex items-start gap-3 bg-white/10 p-3 rounded-xl border border-white/10">
                    <div className="w-6 h-6 bg-indigo-500 rounded-full flex items-center justify-center text-xs font-bold shrink-0">
                      {i + 1}
                    </div>
                    <p className="text-sm font-medium">{s}</p>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function GoalsTracker() {
  const { user, deductCoins } = useAuth();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [newGoal, setNewGoal] = useState('');
  const [platform, setPlatform] = useState<'youtube' | 'instagram' | 'both'>('both');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const path = 'goals';
    const q = query(collection(db, path), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const g = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Goal));
      setGoals(g.sort((a, b) => b.createdAt?.toMillis() - a.createdAt?.toMillis()));
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  const handleAddGoal = async () => {
    if (!newGoal || !user) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to set new goals.");
      return;
    }

    const path = 'goals';
    try {
      await addDoc(collection(db, path), {
        uid: user.uid,
        title: newGoal,
        targetPlatform: platform,
        status: 'active',
        createdAt: serverTimestamp()
      });
      setNewGoal('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const toggleGoal = async (goal: Goal) => {
    const path = `goals/${goal.id}`;
    try {
      await updateDoc(doc(db, 'goals', goal.id), {
        status: goal.status === 'active' ? 'completed' : 'active'
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteGoal = async (id: string) => {
    const path = `goals/${id}`;
    try {
      await deleteDoc(doc(db, 'goals', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-zinc-100 flex items-center justify-between">
        <h2 className="text-lg font-bold text-zinc-900 flex items-center gap-2">
          <Target className="text-indigo-600" size={20} />
          SEO Reach Goals
        </h2>
        <span className="text-xs font-bold bg-indigo-100 text-indigo-600 px-2.5 py-1 rounded-full">
          {goals.filter(g => g.status === 'active').length} Active
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div className="flex gap-2">
          <input 
            type="text" 
            value={newGoal}
            onChange={(e) => setNewGoal(e.target.value)}
            placeholder="e.g., Reach 10k global views..."
            className="flex-1 px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
          />
          <button 
            onClick={handleAddGoal}
            className="p-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition-all flex items-center gap-2 px-4"
          >
            <Plus size={20} />
            <span className="text-xs font-bold">Add (50 Coins)</span>
          </button>
        </div>
        {error && (
          <p className="text-[10px] font-bold text-red-500">{error}</p>
        )}
        
        <div className="space-y-2 max-h-64 overflow-y-auto pr-2 custom-scrollbar">
          {goals.map(goal => (
            <motion.div 
              key={goal.id}
              layout
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              className={cn(
                "flex items-center justify-between p-3 rounded-xl border transition-all",
                goal.status === 'completed' ? "bg-zinc-50 border-zinc-100 opacity-60" : "bg-white border-zinc-200"
              )}
            >
              <div className="flex items-center gap-3">
                <button 
                  onClick={() => toggleGoal(goal)}
                  className={cn(
                    "w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all",
                    goal.status === 'completed' ? "bg-green-500 border-green-500 text-white" : "border-zinc-300 text-transparent hover:border-indigo-500"
                  )}
                >
                  <CheckCircle2 size={14} />
                </button>
                <span className={cn("text-sm font-medium", goal.status === 'completed' && "line-through")}>
                  {goal.title}
                </span>
              </div>
              <button 
                onClick={() => deleteGoal(goal.id)}
                className="text-zinc-400 hover:text-red-500 p-1"
              >
                <Trash2 size={16} />
              </button>
            </motion.div>
          ))}
          {goals.length === 0 && (
            <div className="text-center py-8 text-zinc-400">
              <p className="text-sm italic">No goals set yet. Start reaching!</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryList() {
  const { user } = useAuth();
  const [analyses, setAnalyses] = useState<SEOAnalysis[]>([]);

  useEffect(() => {
    if (!user) return;
    const path = 'analyses';
    const q = query(collection(db, path), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const a = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as SEOAnalysis));
      setAnalyses(a.sort((a, b) => b.createdAt?.toMillis() - a.createdAt?.toMillis()));
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  return (
    <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-zinc-100">
        <h2 className="text-lg font-bold text-zinc-900 flex items-center gap-2">
          <History className="text-indigo-600" size={20} />
          Worldwide History
        </h2>
      </div>
      <div className="divide-y divide-zinc-100 max-h-[400px] overflow-y-auto custom-scrollbar">
        {analyses.map(analysis => (
          <div key={analysis.id} className="p-4 hover:bg-zinc-50 transition-all group">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center",
                  analysis.platform === 'youtube' ? "bg-red-50 text-red-600" : "bg-pink-50 text-pink-600"
                )}>
                  {analysis.platform === 'youtube' ? <Youtube size={16} /> : <Instagram size={16} />}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-zinc-900 truncate max-w-[150px]">{analysis.url}</p>
                    <span className="text-[10px] font-black uppercase tracking-tighter bg-zinc-100 px-1.5 py-0.5 rounded text-zinc-500">
                      {analysis.contentType}
                    </span>
                    {analysis.niche && (
                      <span className="text-[10px] font-black uppercase tracking-tighter bg-indigo-50 px-1.5 py-0.5 rounded text-indigo-600">
                        {analysis.niche}
                      </span>
                    )}
                    {analysis.competitorAnalysis && (
                      <span className="text-[10px] font-black uppercase tracking-tighter bg-amber-50 px-1.5 py-0.5 rounded text-amber-600">
                        Competitors
                      </span>
                    )}
                    {analysis.audienceSentiment && (
                      <span className="text-[10px] font-black uppercase tracking-tighter bg-purple-50 px-1.5 py-0.5 rounded text-purple-600">
                        Sentiment
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-500">
                    {analysis.createdAt?.toDate().toLocaleDateString()} • {analysis.region} • {analysis.language}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {analysis.score !== undefined && (
                  <div className={cn(
                    "text-[10px] font-black px-1.5 py-0.5 rounded",
                    analysis.score >= 80 ? "bg-emerald-50 text-emerald-600" : analysis.score >= 50 ? "bg-amber-50 text-amber-600" : "bg-red-50 text-red-600"
                  )}>
                    {analysis.score}%
                  </div>
                )}
                <a 
                  href={analysis.url} 
                  target="_blank" 
                  rel="noreferrer"
                  className="text-zinc-400 hover:text-indigo-600 p-1"
                >
                  <ExternalLink size={16} />
                </a>
              </div>
            </div>
          </div>
        ))}
        {analyses.length === 0 && (
          <div className="text-center py-12 text-zinc-400">
            <Globe size={40} className="mx-auto mb-3 opacity-20" />
            <p className="text-sm">Your global SEO journey starts here.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function LandingPage() {
  const { login } = useAuth();
  return (
    <div className="min-h-screen bg-white selection:bg-indigo-100 selection:text-indigo-900">
      {/* Hero Section */}
      <nav className="max-w-7xl mx-auto px-6 py-8 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center text-white shadow-lg shadow-indigo-200">
            <Zap size={24} fill="currentColor" />
          </div>
          <h1 className="text-xl font-black tracking-tight text-zinc-900">Vibeseo</h1>
        </div>
        <button 
          onClick={login}
          className="px-6 py-2.5 bg-zinc-900 text-white font-bold rounded-xl hover:bg-black transition-all text-sm"
        >
          Get Started
        </button>
      </nav>

      <main>
        <section className="max-w-7xl mx-auto px-6 py-20 lg:py-32 grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6 }}
          >
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 text-indigo-600 rounded-full text-xs font-bold uppercase tracking-widest mb-6">
              <Sparkles size={14} /> AI-Powered SEO Mastery
            </div>
            <h2 className="text-5xl lg:text-7xl font-black text-zinc-900 tracking-tight leading-[0.9] mb-8">
              Reach the <span className="text-indigo-600">Global</span> Audience.
            </h2>
            <p className="text-xl text-zinc-500 mb-10 leading-relaxed max-w-lg">
              The ultimate hyperactive SEO system for YouTube and Instagram. 
              Analyze global trends, viral patterns, and optimize your content with Vibe Coins.
            </p>
            <div className="flex flex-col sm:flex-row gap-4">
              <button 
                onClick={login}
                className="px-8 py-4 bg-indigo-600 text-white font-bold rounded-2xl shadow-xl shadow-indigo-200 hover:bg-indigo-700 transition-all flex items-center justify-center gap-3 text-lg"
              >
                Start Your Journey <ChevronRight size={20} />
              </button>
              <div className="flex items-center gap-4 px-6 py-4 bg-zinc-50 border border-zinc-200 rounded-2xl">
                <div className="flex -space-x-2">
                  {[1,2,3].map(i => (
                    <img key={i} src={`https://picsum.photos/seed/${i}/40/40`} className="w-8 h-8 rounded-full border-2 border-white" alt="" />
                  ))}
                </div>
                <p className="text-sm font-bold text-zinc-600">Join 10k+ Creators</p>
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="relative"
          >
            <div className="absolute -inset-4 bg-indigo-600/10 blur-3xl rounded-full" />
            <div className="relative bg-zinc-900 rounded-[2.5rem] p-8 shadow-2xl border border-white/10">
              <div className="flex items-center justify-between mb-8">
                <div className="flex gap-1.5">
                  <div className="w-3 h-3 rounded-full bg-red-500" />
                  <div className="w-3 h-3 rounded-full bg-amber-500" />
                  <div className="w-3 h-3 rounded-full bg-emerald-500" />
                </div>
                <div className="px-3 py-1 bg-white/5 rounded-full text-[10px] font-bold text-zinc-500 uppercase tracking-widest">
                  Live Analysis
                </div>
              </div>
              <div className="space-y-4">
                <div className="h-4 w-3/4 bg-white/10 rounded-full" />
                <div className="h-4 w-1/2 bg-white/10 rounded-full" />
                <div className="grid grid-cols-3 gap-4 mt-8">
                  {[1,2,3].map(i => (
                    <div key={i} className="h-24 bg-white/5 rounded-2xl border border-white/5" />
                  ))}
                </div>
                <div className="h-32 bg-indigo-600/20 rounded-2xl border border-indigo-500/30 mt-4 flex items-center justify-center">
                  <BarChart3 className="text-indigo-400" size={48} />
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        <section className="bg-zinc-50 py-24 border-y border-zinc-200">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 md:grid-cols-3 gap-12">
            <div className="space-y-4">
              <div className="w-12 h-12 bg-white rounded-2xl shadow-sm border border-zinc-200 flex items-center justify-center text-indigo-600">
                <Zap size={24} />
              </div>
              <h3 className="text-xl font-bold text-zinc-900">Hyperactive Engine</h3>
              <p className="text-zinc-500">Real-time analysis of worldwide metadata patterns for instant optimization.</p>
            </div>
            <div className="space-y-4">
              <div className="w-12 h-12 bg-white rounded-2xl shadow-sm border border-zinc-200 flex items-center justify-center text-indigo-600">
                <Award size={24} />
              </div>
              <h3 className="text-xl font-bold text-zinc-900">Mastery Roadmap</h3>
              <p className="text-zinc-500">AI-controlled progression from beginner to master with actionable steps.</p>
            </div>
            <div className="space-y-4">
              <div className="w-12 h-12 bg-white rounded-2xl shadow-sm border border-zinc-200 flex items-center justify-center text-indigo-600">
                <Globe size={24} />
              </div>
              <h3 className="text-xl font-bold text-zinc-900">Global Reach</h3>
              <p className="text-zinc-500">Break borders and reach audiences worldwide with localized SEO strategies.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="max-w-7xl mx-auto px-6 py-12 flex flex-col sm:flex-row items-center justify-between gap-6 border-t border-zinc-100">
        <div className="flex items-center gap-2">
          <Zap className="text-indigo-600" size={20} />
          <span className="font-bold text-zinc-900">Vibeseo</span>
        </div>
        <p className="text-sm text-zinc-400">© 2026 Vibeseo. All rights reserved.</p>
        <div className="flex gap-6">
          <a href="#" className="text-sm font-bold text-zinc-500 hover:text-indigo-600">Terms</a>
          <a href="#" className="text-sm font-bold text-zinc-500 hover:text-indigo-600">Privacy</a>
        </div>
      </footer>
    </div>
  );
}

function QuickSuggestions() {
  const { deductCoins } = useAuth();
  const [topic, setTopic] = useState('');
  const [platform, setPlatform] = useState<'youtube' | 'instagram'>('youtube');
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!topic) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to get suggestions.");
      return;
    }

    setLoading(true);
    try {
      const res = await generateSuggestions(platform, topic);
      setSuggestions(res);
    } catch (err) {
      console.error("Failed to generate suggestions:", err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-zinc-100 bg-indigo-600 text-white">
        <h2 className="text-lg font-bold flex items-center gap-2">
          <TrendingUp size={20} />
          Quick SEO Suggestions
        </h2>
        <p className="text-xs opacity-80 mt-1">Get 5 hyper-focused tips for any topic instantly.</p>
      </div>
      <div className="p-6 space-y-4">
        <div className="flex gap-2">
          <input 
            type="text" 
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Enter topic (e.g., 'vlog', 'fitness')..."
            className="flex-1 px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
          />
          <select 
            value={platform}
            onChange={(e) => setPlatform(e.target.value as any)}
            className="px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-sm font-bold outline-none"
          >
            <option value="youtube">YT</option>
            <option value="instagram">IG</option>
          </select>
        </div>
        <button 
          onClick={handleGenerate}
          disabled={loading || !topic}
          className="w-full py-2.5 bg-zinc-900 hover:bg-black text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
        >
          {loading ? <Loader2 className="animate-spin" size={18} /> : <Sparkles size={18} />}
          {loading ? "Generating..." : "Generate Tips (50 Coins)"}
        </button>
        {error && (
          <p className="mt-2 text-[10px] font-bold text-red-500">{error}</p>
        )}

        <AnimatePresence>
          {suggestions.length > 0 && (
            <motion.div 
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              className="space-y-2 mt-4"
            >
              {suggestions.map((s, i) => (
                <div key={i} className="flex gap-3 p-3 bg-indigo-50 border border-indigo-100 rounded-xl text-sm text-indigo-900">
                  <span className="font-black text-indigo-400">0{i+1}</span>
                  {s}
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function MasteryJourney() {
  const { user, deductCoins } = useAuth();
  const [journey, setJourney] = useState<UserJourney | null>(null);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const path = 'journeys';
    const q = query(collection(db, path), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (!snapshot.empty) {
        const doc = snapshot.docs[0];
        setJourney({ id: doc.id, ...doc.data() } as UserJourney);
      } else {
        setJourney(null);
      }
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  const startJourney = async (platform: 'youtube' | 'instagram' | 'both', level: string) => {
    if (!user) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to start your journey.");
      return;
    }

    setStarting(true);
    try {
      const steps = await generateMasteryRoadmap(platform, level);
      const roadmap: RoadmapStep[] = steps.map((s: any, i: number) => ({
        ...s,
        status: i === 0 ? 'active' : 'locked'
      }));

      const path = 'journeys';
      await addDoc(collection(db, path), {
        uid: user.uid,
        platform,
        currentLevel: level,
        roadmap,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Failed to start journey:", err);
    } finally {
      setStarting(false);
    }
  };

  const completeStep = async (stepId: string) => {
    if (!journey) return;
    const newRoadmap = journey.roadmap.map((step, index) => {
      if (step.id === stepId) {
        return { ...step, status: 'completed' as const };
      }
      // Unlock the next step
      if (index > 0 && journey.roadmap[index - 1].id === stepId) {
        return { ...step, status: 'active' as const };
      }
      // If we just completed a step, unlock the next one in sequence
      const prevStepIndex = journey.roadmap.findIndex(s => s.id === stepId);
      if (index === prevStepIndex + 1) {
        return { ...step, status: 'active' as const };
      }
      return step;
    });

    const path = `journeys/${journey.id}`;
    try {
      await updateDoc(doc(db, 'journeys', journey.id), {
        roadmap: newRoadmap,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  if (!journey) {
    return (
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden p-8 text-center">
        <div className="w-16 h-16 bg-indigo-100 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-6">
          <Map size={32} />
        </div>
        <h2 className="text-2xl font-black text-zinc-900 mb-2">Start Your Mastery Journey</h2>
        <p className="text-zinc-500 mb-8 max-w-sm mx-auto">
          Let our AI build a controlled, step-by-step roadmap to take you from a beginner to a worldwide SEO master.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {['beginner', 'intermediate', 'advanced'].map((level) => (
            <button
              key={level}
              disabled={starting}
              onClick={() => startJourney('both', level)}
              className="px-6 py-4 bg-zinc-50 border border-zinc-200 rounded-xl font-bold text-zinc-700 hover:border-indigo-600 hover:text-indigo-600 transition-all capitalize flex flex-col items-center gap-2"
            >
              <Award size={24} className="text-indigo-400" />
              {level}
            </button>
          ))}
        </div>
        {starting && (
          <div className="mt-6 flex items-center justify-center gap-2 text-indigo-600 font-bold">
            <Loader2 className="animate-spin" size={20} />
            Building your AI Roadmap...
          </div>
        )}
      </div>
    );
  }

  const activeStep = journey.roadmap.find(s => s.status === 'active');
  const progress = (journey.roadmap.filter(s => s.status === 'completed').length / journey.roadmap.length) * 100;

  return (
    <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
      <div className="p-6 border-b border-zinc-100 bg-zinc-900 text-white flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Award className="text-indigo-400" size={20} />
            Mastery Journey: {journey.currentLevel}
          </h2>
          <p className="text-xs text-zinc-400 mt-1">Controlled progression to Worldwide Master status.</p>
        </div>
        <div className="text-right">
          <span className="text-2xl font-black text-indigo-400">{Math.round(progress)}%</span>
          <p className="text-[10px] uppercase tracking-widest text-zinc-500">Progress</p>
        </div>
      </div>
      
      <div className="p-6">
        <div className="w-full bg-zinc-100 h-2 rounded-full mb-8 overflow-hidden">
          <motion.div 
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            className="h-full bg-indigo-600"
          />
        </div>

        <div className="space-y-6">
          {journey.roadmap.sort((a, b) => a.order - b.order).map((step, index) => (
            <div key={step.id} className="relative flex gap-6">
              {index !== journey.roadmap.length - 1 && (
                <div className={cn(
                  "absolute left-4 top-10 bottom-0 w-0.5 -translate-x-1/2",
                  step.status === 'completed' ? "bg-indigo-600" : "bg-zinc-100"
                )} />
              )}
              <div className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 transition-all",
                step.status === 'completed' ? "bg-indigo-600 text-white" : 
                step.status === 'active' ? "bg-white border-2 border-indigo-600 text-indigo-600 shadow-lg shadow-indigo-100" : 
                "bg-zinc-100 text-zinc-400"
              )}>
                {step.status === 'completed' ? <CheckCircle2 size={16} /> : <span>{step.order}</span>}
              </div>
              <div className={cn(
                "flex-1 pb-6",
                step.status === 'locked' && "opacity-50"
              )}>
                <div className="flex items-center justify-between mb-1">
                  <h3 className="font-bold text-zinc-900">{step.title}</h3>
                  {step.status === 'active' && (
                    <span className="text-[10px] font-black uppercase tracking-widest bg-indigo-100 text-indigo-600 px-2 py-0.5 rounded">Current Task</span>
                  )}
                </div>
                <p className="text-sm text-zinc-500 leading-relaxed mb-4">{step.description}</p>
                {step.status === 'active' && (
                  <button 
                    onClick={() => completeStep(step.id)}
                    className="px-4 py-2 bg-indigo-600 text-white text-xs font-bold rounded-lg hover:bg-indigo-700 transition-all flex items-center gap-2"
                  >
                    <Flag size={14} /> Mark as Completed
                  </button>
                )}
                {step.status === 'locked' && (
                  <div className="flex items-center gap-1.5 text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                    <Lock size={12} /> Locked Step
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function KeywordResearchTool() {
  const { user, deductCoins } = useAuth();
  const [niche, setNiche] = useState('');
  const [region, setRegion] = useState('India');
  const [language, setLanguage] = useState('Hinglish');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<KeywordResearch | null>(null);
  const [history, setHistory] = useState<KeywordResearch[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const path = 'keywords';
    const q = query(collection(db, path), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const h = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as KeywordResearch));
      setHistory(h.sort((a, b) => b.createdAt?.toMillis() - a.createdAt?.toMillis()));
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  const handleResearch = async () => {
    if (!niche || !user) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to research keywords.");
      return;
    }

    setLoading(true);
    setResults(null);
    try {
      const keywords = await generateKeywords(niche, region, language);
      const researchData = {
        uid: user.uid,
        niche,
        region,
        language,
        keywords,
        createdAt: serverTimestamp()
      };
      
      const path = 'keywords';
      const docRef = await addDoc(collection(db, path), researchData);
      // Mocking createdAt for immediate UI update
      setResults({ id: docRef.id, ...researchData, createdAt: { toDate: () => new Date() } } as any);
    } catch (err) {
      console.error("Keyword research failed:", err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-zinc-100 bg-indigo-600 text-white">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Search size={20} />
            Indian Keyword Research Tool
          </h2>
          <p className="text-xs opacity-80 mt-1">Find high-volume, low-competition keywords for the Desi market.</p>
        </div>
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Niche</label>
              <input 
                type="text" 
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
                placeholder="e.g. Cricket, Cooking"
                className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Region</label>
              <select 
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              >
                <option value="India">India (All)</option>
                <option value="North India">North India</option>
                <option value="South India">South India</option>
                <option value="West India">West India</option>
                <option value="East India">East India</option>
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">Language</label>
              <input 
                type="text" 
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="e.g. Hinglish, Hindi"
                className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
          </div>
          <button 
            onClick={handleResearch}
            disabled={loading || !niche}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-300 text-white font-bold rounded-xl shadow-lg transition-all flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 className="animate-spin" size={20} /> : <Search size={20} />}
            {loading ? "Researching Keywords..." : "Generate Keywords (50 Coins)"}
          </button>
          {error && (
            <div className="mt-4 p-4 bg-red-50 border border-red-100 rounded-xl flex items-center gap-3 text-red-600 text-sm font-medium">
              <AlertCircle size={18} />
              {error}
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {results && (
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden"
          >
            <div className="p-6 border-b border-zinc-100 flex items-center justify-between">
              <h3 className="font-bold text-zinc-900">Results for "{results.niche}"</h3>
              <div className="flex gap-2">
                <span className="text-[10px] font-bold bg-zinc-100 px-2 py-1 rounded-full text-zinc-500 uppercase">{results.region}</span>
                <span className="text-[10px] font-bold bg-zinc-100 px-2 py-1 rounded-full text-zinc-500 uppercase">{results.language}</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-50 border-b border-zinc-100">
                    <th className="p-4 text-xs font-bold uppercase tracking-wider text-zinc-400">Keyword</th>
                    <th className="p-4 text-xs font-bold uppercase tracking-wider text-zinc-400">Volume</th>
                    <th className="p-4 text-xs font-bold uppercase tracking-wider text-zinc-400">Competition</th>
                    <th className="p-4 text-xs font-bold uppercase tracking-wider text-zinc-400">Trend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {results.keywords.map((kw, i) => (
                    <tr key={i} className="hover:bg-zinc-50 transition-colors">
                      <td className="p-4 text-sm font-bold text-zinc-900">{kw.term}</td>
                      <td className="p-4">
                        <span className={cn(
                          "text-[10px] font-bold px-2 py-1 rounded-full",
                          kw.volume === 'Very High' ? "bg-purple-100 text-purple-600" :
                          kw.volume === 'High' ? "bg-emerald-100 text-emerald-600" :
                          kw.volume === 'Medium' ? "bg-amber-100 text-amber-600" : "bg-zinc-100 text-zinc-600"
                        )}>
                          {kw.volume}
                        </span>
                      </td>
                      <td className="p-4">
                        <span className={cn(
                          "text-[10px] font-bold px-2 py-1 rounded-full",
                          kw.competition === 'High' ? "bg-red-100 text-red-600" :
                          kw.competition === 'Medium' ? "bg-amber-100 text-amber-600" : "bg-emerald-100 text-emerald-600"
                        )}>
                          {kw.competition}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-1.5">
                          {kw.trend === 'Rising' ? <TrendingUp size={14} className="text-emerald-500" /> : 
                           kw.trend === 'Declining' ? <TrendingUp size={14} className="text-red-500 rotate-180" /> : 
                           <div className="w-3 h-0.5 bg-zinc-300" />}
                          <span className="text-xs font-medium text-zinc-600">{kw.trend}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {history.length > 0 && (
        <div className="space-y-4">
          <h3 className="text-sm font-bold text-zinc-400 uppercase tracking-widest">Recent Research</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {history.slice(0, 4).map((item) => (
              <button 
                key={item.id}
                onClick={() => setResults(item)}
                className="p-4 bg-white border border-zinc-200 rounded-2xl text-left hover:border-indigo-600 transition-all group"
              >
                <div className="flex justify-between items-start mb-2">
                  <p className="font-bold text-zinc-900 group-hover:text-indigo-600 transition-colors">{item.niche}</p>
                  <Search size={14} className="text-zinc-300 group-hover:text-indigo-400" />
                </div>
                <div className="flex gap-2">
                  <span className="text-[10px] text-zinc-500">{item.region}</span>
                  <span className="text-[10px] text-zinc-500">•</span>
                  <span className="text-[10px] text-zinc-500">{item.language}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CompetitorTracker() {
  const { user, deductCoins } = useAuth();
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [newHandle, setNewHandle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [platform, setPlatform] = useState<'youtube' | 'instagram'>('youtube');
  const [loading, setLoading] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const path = 'competitors';
    const q = query(collection(db, path), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const c = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Competitor));
      setCompetitors(c.sort((a, b) => b.createdAt?.toMillis() - a.createdAt?.toMillis()));
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  const handleAddCompetitor = async () => {
    if (!newHandle || !newUrl || !user) return;
    if (competitors.length >= 5) {
      setError("You can only track up to 5 competitors.");
      return;
    }
    const path = 'competitors';
    try {
      await addDoc(collection(db, path), {
        uid: user.uid,
        platform,
        handle: newHandle,
        url: newUrl,
        createdAt: serverTimestamp()
      });
      setNewHandle('');
      setNewUrl('');
      setError(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleDeleteCompetitor = async (id: string) => {
    const path = `competitors/${id}`;
    try {
      await deleteDoc(doc(db, 'competitors', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleAnalyze = async (competitor: Competitor) => {
    if (!user) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to analyze competitor strategy.");
      return;
    }

    setAnalyzingId(competitor.id);
    try {
      const data = await analyzeCompetitor(competitor.platform, competitor.handle, competitor.url);
      const path = `competitors/${competitor.id}`;
      await updateDoc(doc(db, 'competitors', competitor.id), {
        lastAnalysis: data.analysisMarkdown,
        strategyInsights: data.strategyInsights,
        performanceScore: data.performanceScore,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Competitor analysis failed:", err);
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleAnalyzeContent = async (competitor: Competitor, contentUrl: string) => {
    if (!user || !contentUrl) return;
    setError(null);

    const success = await deductCoins(50);
    if (!success) {
      setError("Not enough Vibe Coins! Please top up to audit specific content.");
      return;
    }

    setAnalyzingId(`${competitor.id}-content`);
    try {
      const data = await analyzeCompetitorContent(competitor.platform, competitor.handle, competitor.url, contentUrl);
      const path = `competitors/${competitor.id}`;
      await updateDoc(doc(db, 'competitors', competitor.id), {
        contentUrl,
        contentAnalysis: data.contentAnalysisMarkdown,
        contentOptimizationSuggestions: data.optimizationSuggestions,
        contentPerformanceScore: data.contentPerformanceScore,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      console.error("Content analysis failed:", err);
    } finally {
      setAnalyzingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-zinc-100 bg-zinc-900 text-white">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Users className="text-indigo-400" size={20} />
            Competitor Tracker
          </h2>
          <p className="text-xs text-zinc-400 mt-1">Track up to 5 competitors and get AI-powered strategy updates.</p>
        </div>
        <div className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Platform</label>
              <select 
                value={platform}
                onChange={(e) => setPlatform(e.target.value as any)}
                className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-sm font-bold outline-none"
              >
                <option value="youtube">YouTube</option>
                <option value="instagram">Instagram</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Handle/Name</label>
              <input 
                type="text" 
                value={newHandle}
                onChange={(e) => setNewHandle(e.target.value)}
                placeholder="e.g. @MrBeast"
                className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-sm outline-none"
              />
            </div>
            <div className="space-y-1 lg:col-span-2">
              <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Profile URL</label>
              <div className="flex gap-2">
                <input 
                  type="text" 
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-sm outline-none"
                />
                <button 
                  onClick={handleAddCompetitor}
                  disabled={competitors.length >= 5 || !newHandle || !newUrl}
                  className="px-4 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:bg-zinc-300 transition-all"
                >
                  <Plus size={20} />
                </button>
              </div>
            </div>
          </div>
          {competitors.length >= 5 && (
            <p className="text-xs text-amber-600 font-medium flex items-center gap-1">
              <AlertCircle size={12} /> Maximum tracking limit reached (5/5)
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6">
        {competitors.map(competitor => (
          <CompetitorCard 
            key={competitor.id} 
            competitor={competitor} 
            onAnalyze={handleAnalyze} 
            onAnalyzeContent={handleAnalyzeContent}
            onDelete={handleDeleteCompetitor}
            isAnalyzing={analyzingId === competitor.id}
            isAnalyzingContent={analyzingId === `${competitor.id}-content`}
          />
        ))}
        {competitors.length === 0 && (
          <div className="text-center py-20 bg-white rounded-3xl border border-dashed border-zinc-200">
            <Users size={48} className="mx-auto mb-4 text-zinc-200" />
            <h3 className="text-lg font-bold text-zinc-900">No competitors tracked yet</h3>
            <p className="text-sm text-zinc-500 mt-1">Add your first competitor above to start tracking their strategy.</p>
          </div>
        )}
      </div>
    </div>
  );
}

// --- Helper for thumbnails ---
const getYoutubeThumbnail = (url: string) => {
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  if (match && match[2].length === 11) {
    return `https://img.youtube.com/vi/${match[2]}/mqdefault.jpg`;
  }
  return null;
};

function CompetitorCard({ 
  competitor, 
  onAnalyze, 
  onAnalyzeContent,
  onDelete,
  isAnalyzing, 
  isAnalyzingContent 
}: { 
  competitor: Competitor, 
  onAnalyze: (c: Competitor) => void, 
  onAnalyzeContent: (c: Competitor, url: string) => void,
  onDelete: (id: string) => void,
  isAnalyzing: boolean,
  isAnalyzingContent: boolean
}) {
  const [contentUrl, setContentUrl] = useState(competitor.contentUrl || '');
  const thumbnail = getYoutubeThumbnail(competitor.contentUrl || '');

  return (
    <motion.div 
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden"
    >
      <div className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6 border-b border-zinc-100">
        <div className="flex items-center gap-4">
          <div className={cn(
            "w-12 h-12 rounded-xl flex items-center justify-center",
            competitor.platform === 'youtube' ? "bg-red-50 text-red-600" : "bg-pink-50 text-pink-600"
          )}>
            {competitor.platform === 'youtube' ? <Youtube size={24} /> : <Instagram size={24} />}
          </div>
          <div>
            <h3 className="text-lg font-black text-zinc-900">{competitor.handle}</h3>
            <a href={competitor.url} target="_blank" rel="noreferrer" className="text-xs text-indigo-600 hover:underline flex items-center gap-1">
              View Profile <ExternalLink size={10} />
            </a>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          {competitor.performanceScore !== undefined && (
            <div className="text-right">
              <div className="text-2xl font-black text-indigo-600">{competitor.performanceScore}%</div>
              <div className="flex items-center justify-end gap-1">
                <div className="text-[10px] uppercase tracking-widest text-zinc-400 font-bold">Perf. Score</div>
                <ScoreTooltip text="Calculated based on content consistency, engagement rate, reach growth, and keyword relevance compared to niche benchmarks." />
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <button 
              onClick={() => onAnalyze(competitor)}
              disabled={isAnalyzing}
              className="px-4 py-2 bg-zinc-900 text-white text-xs font-bold rounded-xl hover:bg-black transition-all flex items-center gap-2"
            >
              {isAnalyzing ? <Loader2 className="animate-spin" size={14} /> : <Zap size={14} />}
              {competitor.lastAnalysis ? "Refresh Audit (50 Coins)" : "Run AI Audit (50 Coins)"}
            </button>
            <button 
              onClick={() => onDelete(competitor.id)}
              className="p-2 text-zinc-400 hover:text-red-500 transition-colors"
            >
              <Trash2 size={20} />
            </button>
          </div>
        </div>
      </div>

      <div className="p-6 bg-zinc-50/50 border-b border-zinc-100">
        <div className="flex flex-col sm:flex-row gap-4 items-end">
          <div className="flex-1 space-y-2">
            <div>
              <label className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Deep Content Analysis</label>
              <p className="text-[10px] text-zinc-500 mt-0.5">Paste a specific video or post URL to compare its performance against their overall profile metrics.</p>
            </div>
            <input 
              type="text" 
              value={contentUrl}
              onChange={(e) => setContentUrl(e.target.value)}
              placeholder="e.g. https://www.youtube.com/watch?v=..."
              className="w-full px-4 py-2 bg-white border border-zinc-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
            />
          </div>
          <button 
            onClick={() => onAnalyzeContent(competitor, contentUrl)}
            disabled={isAnalyzingContent || !contentUrl}
            className="px-6 py-2 bg-indigo-600 text-white text-xs font-bold rounded-xl hover:bg-indigo-700 disabled:bg-zinc-300 transition-all flex items-center gap-2 whitespace-nowrap h-[38px] shadow-sm shadow-indigo-200"
          >
            {isAnalyzingContent ? <Loader2 className="animate-spin" size={14} /> : <BarChart3 size={14} />}
            Analyze Content (50 Coins)
          </button>
        </div>
      </div>

      {competitor.lastAnalysis && (
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-8 border-b border-zinc-100">
          <div className="lg:col-span-8">
            <h4 className="text-xs font-black uppercase tracking-widest text-zinc-400 mb-4">Latest Performance Audit</h4>
            <div className="prose prose-sm prose-indigo max-w-none bg-zinc-50 p-6 rounded-2xl border border-zinc-100">
              <ReactMarkdown>{competitor.lastAnalysis}</ReactMarkdown>
            </div>
          </div>
          <div className="lg:col-span-4 space-y-6">
            <div>
              <h4 className="text-xs font-black uppercase tracking-widest text-zinc-400 mb-4">Strategy Insights</h4>
              <div className="space-y-3">
                {competitor.strategyInsights?.map((insight, i) => (
                  <div key={i} className="flex gap-3 p-3 bg-indigo-50 border border-indigo-100 rounded-xl text-xs text-indigo-900 font-medium">
                    <div className="w-5 h-5 bg-indigo-600 text-white rounded-full flex items-center justify-center text-[10px] shrink-0">{i+1}</div>
                    {insight}
                  </div>
                ))}
              </div>
            </div>
            <div className="p-4 bg-zinc-900 rounded-2xl text-white">
              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">Last Updated</p>
              <p className="text-sm font-bold">{competitor.updatedAt?.toDate().toLocaleString()}</p>
            </div>
          </div>
        </div>
      )}

      {competitor.contentAnalysis && (
        <div className="p-6 bg-indigo-50/30">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 mb-8">
            <div className="flex items-center gap-4">
              {thumbnail ? (
                <div className="relative group shrink-0">
                  <img 
                    src={thumbnail} 
                    alt="Content Preview" 
                    className="w-32 h-20 object-cover rounded-xl border-2 border-white shadow-md"
                    referrerPolicy="no-referrer"
                  />
                  <div className="absolute inset-0 bg-black/40 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Play size={20} className="text-white" fill="currentColor" />
                  </div>
                  {competitor.contentPerformanceScore !== undefined && (
                    <div className="absolute bottom-1.5 right-1.5 px-2 py-0.5 bg-indigo-600/90 backdrop-blur-sm text-white rounded-lg font-black text-[10px] shadow-lg border border-white/20">
                      {competitor.contentPerformanceScore}%
                    </div>
                  )}
                </div>
              ) : (
                <div className="w-12 h-12 bg-indigo-600 rounded-xl flex items-center justify-center text-white shrink-0">
                  <Play size={24} fill="currentColor" />
                </div>
              )}
              <div>
                <h4 className="text-sm font-black text-zinc-900">Specific Content Audit</h4>
                <p className="text-[10px] text-zinc-500 truncate max-w-[200px] sm:max-w-md">{competitor.contentUrl}</p>
              </div>
            </div>

            <div className="flex items-center gap-8 w-full md:w-auto">
              {competitor.performanceScore !== undefined && (
                <div className="flex-1 md:flex-none">
                  <div className="text-[10px] uppercase tracking-widest text-zinc-400 font-bold mb-1">Benchmark Score</div>
                  <div className="flex items-center gap-2">
                    <div className="text-xl font-black text-zinc-400">{competitor.performanceScore}%</div>
                    <div className="h-1 w-12 bg-zinc-200 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-zinc-400" 
                        style={{ width: `${competitor.performanceScore}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
              {competitor.contentPerformanceScore !== undefined && (
                <div className="flex-1 md:flex-none">
                  <div className="text-[10px] uppercase tracking-widest text-indigo-400 font-bold mb-1">Content Score</div>
                  <div className="flex items-center gap-2">
                    <div className="text-xl font-black text-indigo-600">{competitor.contentPerformanceScore}%</div>
                    <div className="h-1 w-12 bg-indigo-100 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-indigo-600" 
                        style={{ width: `${competitor.contentPerformanceScore}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-4">
              <h5 className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Comparison & Analysis</h5>
              <div className="prose prose-sm prose-indigo max-w-none bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm">
                <ReactMarkdown>{competitor.contentAnalysis}</ReactMarkdown>
              </div>
            </div>
            <div className="space-y-4">
              <h5 className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Optimization Opportunities</h5>
              <div className="space-y-3">
                {competitor.contentOptimizationSuggestions?.map((suggestion, i) => (
                  <div key={i} className="flex gap-3 p-4 bg-white border border-zinc-200 rounded-2xl shadow-sm text-xs text-zinc-700 font-medium">
                    <div className="w-6 h-6 bg-emerald-500 text-white rounded-full flex items-center justify-center text-[10px] shrink-0 font-bold">
                      <Zap size={12} fill="currentColor" />
                    </div>
                    {suggestion}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}

// --- Regional Trends Component ---
function RegionalTrends() {
  const { deductCoins } = useAuth();
  const [niche, setNiche] = useState('Tech & Gadgets');
  const [trends, setTrends] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTrends = useCallback(async (isManual = false) => {
    if (isManual) {
      const success = await deductCoins(50);
      if (!success) {
        setError("Not enough Vibe Coins! Please top up to explore regional trends.");
        return;
      }
    }

    setLoading(true);
    setError(null);
    try {
      const data = await getRegionalTrends(niche);
      setTrends(data);
    } catch (err: any) {
      console.error("Failed to fetch trends:", err);
      if (err.message === "QUOTA_EXCEEDED") {
        setError("API rate limit reached. We're using cached data where possible, but new analysis is temporarily paused. Please try again in a few minutes.");
      } else {
        setError("Failed to load regional trends. Please check your connection and try again.");
      }
    } finally {
      setLoading(false);
    }
  }, [niche, deductCoins]);

  useEffect(() => {
    fetchTrends(false); // Free initial load
  }, [fetchTrends]);

  const niches = [
    'Tech & Gadgets',
    'Food & Cooking',
    'Entertainment & Comedy',
    'Finance & Business',
    'Fashion & Lifestyle',
    'Education & Upskilling',
    'Travel & Vlogging'
  ];

  const COLORS = ['#4f46e5', '#10b981', '#f59e0b', '#ef4444'];

  return (
    <div className="bg-white rounded-3xl p-8 shadow-sm border border-zinc-200">
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div>
          <h2 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
            <TrendingUp className="text-indigo-600" size={24} />
            Regional Trend Explorer
          </h2>
          <p className="text-sm text-zinc-500">Visualizing top topics across India</p>
        </div>
        <select
          value={niche}
          onChange={(e) => {
            setNiche(e.target.value);
            fetchTrends(true); // Charge for manual changes
          }}
          className="bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-2 text-sm font-medium text-zinc-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
        >
          {niches.map(n => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="h-[400px] flex flex-col items-center justify-center text-zinc-400">
          <Loader2 className="animate-spin mb-4" size={32} />
          <p className="text-sm font-medium">Analyzing regional patterns...</p>
        </div>
      ) : error ? (
        <div className="h-[400px] flex flex-col items-center justify-center text-center p-8 bg-zinc-50 rounded-3xl border border-dashed border-zinc-200">
          <AlertCircle className="text-amber-500 mb-4" size={48} />
          <h3 className="text-lg font-bold text-zinc-900 mb-2">Trend Analysis Unavailable</h3>
          <p className="text-sm text-zinc-500 max-w-md mb-6">{error}</p>
          <button 
            onClick={() => fetchTrends(true)}
            className="px-6 py-2 bg-zinc-900 text-white text-xs font-bold rounded-xl hover:bg-black transition-all flex items-center gap-2"
          >
            <TrendingUp size={14} />
            Retry Analysis
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-7 h-[350px] w-full">
            <h3 className="text-xs font-bold text-zinc-400 mb-6 uppercase tracking-widest">Interest Score by Region</h3>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trends}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis 
                  dataKey="region" 
                  axisLine={false} 
                  tickLine={false} 
                  tick={{fontSize: 12, fontWeight: 600, fill: '#64748b'}} 
                />
                <YAxis 
                  axisLine={false} 
                  tickLine={false} 
                  tick={{fontSize: 12, fill: '#64748b'}} 
                />
                <Tooltip 
                  cursor={{fill: '#f8fafc'}}
                  contentStyle={{ 
                    borderRadius: '16px', 
                    border: 'none', 
                    boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)' 
                  }}
                />
                <Bar dataKey="interestScore" radius={[6, 6, 0, 0]} barSize={40}>
                  {trends.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {trends.map((regionData, idx) => (
              <div key={regionData.region} className="p-5 rounded-2xl bg-zinc-50 border border-zinc-100 hover:border-zinc-200 transition-colors">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-black text-zinc-400 uppercase tracking-[0.2em]">{regionData.region}</span>
                  <div className={cn(
                    "w-2.5 h-2.5 rounded-full shadow-sm",
                    idx === 0 ? "bg-indigo-500" : idx === 1 ? "bg-emerald-500" : idx === 2 ? "bg-amber-500" : "bg-red-500"
                  )} />
                </div>
                <div className="space-y-4">
                  <div>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-2">Trending Topics</p>
                    <div className="flex flex-wrap gap-1.5">
                      {regionData.topics.slice(0, 2).map((t: string) => (
                        <span key={t} className="text-[10px] font-bold bg-white border border-zinc-200 px-2 py-1 rounded-lg text-zinc-700 shadow-sm">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-2">High-Volume Keywords</p>
                    <div className="flex flex-wrap gap-x-2 gap-y-1">
                      {regionData.keywords.slice(0, 4).map((k: string) => (
                        <span key={k} className="text-[11px] font-bold text-indigo-600 hover:text-indigo-700 cursor-default">
                          #{k}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Dashboard() {
  const [activeTab, setActiveTab] = useState('dashboard');

  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-8 space-y-8">
                <div className="bg-zinc-900 rounded-3xl p-8 text-white relative overflow-hidden">
                  <div className="relative z-10">
                    <h2 className="text-3xl font-black mb-2">Worldwide SEO Mastery</h2>
                    <p className="text-zinc-400 max-w-md">
                      Our system analyzes global metadata patterns to ensure your content isn't just seen, but remembered.
                    </p>
                    <div className="mt-6 flex gap-4">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-indigo-400">
                        <CheckCircle2 size={14} /> Real-time Analysis
                      </div>
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-indigo-400">
                        <CheckCircle2 size={14} /> Global Trends
                      </div>
                    </div>
                  </div>
                  <Globe className="absolute -right-20 -bottom-20 w-64 h-64 text-white/5" />
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm">
                    <div className="w-10 h-10 bg-red-50 text-red-600 rounded-xl flex items-center justify-center mb-4">
                      <Youtube size={20} />
                    </div>
                    <h3 className="font-bold text-zinc-900">YouTube SEO</h3>
                    <p className="text-xs text-zinc-500 mt-1">Algorithm-focused optimization for watch time and CTR.</p>
                  </div>
                  <div className="bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm">
                    <div className="w-10 h-10 bg-pink-50 text-pink-600 rounded-xl flex items-center justify-center mb-4">
                      <Instagram size={20} />
                    </div>
                    <h3 className="font-bold text-zinc-900">Instagram SEO</h3>
                    <p className="text-xs text-zinc-500 mt-1">Hashtag and engagement strategies for viral reach.</p>
                  </div>
                  <div className="bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm">
                    <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mb-4">
                      <Globe size={20} />
                    </div>
                    <h3 className="font-bold text-zinc-900">Global Reach</h3>
                    <p className="text-xs text-zinc-500 mt-1">Cross-border content optimization for worldwide access.</p>
                  </div>
                </div>

                <RegionalTrends />
              </div>
              <div className="lg:col-span-4 space-y-8">
                <QuickSuggestions />
              </div>
            </div>
          </div>
        );
      case 'journey':
        return <MasteryJourney />;
      case 'keywords':
        return <KeywordResearchTool />;
      case 'competitors':
        return <CompetitorTracker />;
      case 'analysis':
        return <AnalysisTool />;
      case 'goals':
        return <GoalsTracker />;
      case 'history':
        return <HistoryList />;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50">
      <OnboardingTour />
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />
      <Navbar />
      <main className="lg:ml-64 p-6 pb-24 lg:pb-6">
        <div className="max-w-5xl mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
      <MobileNav activeTab={activeTab} setActiveTab={setActiveTab} />
    </div>
  );
}

function AppContent() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50">
        <Loader2 className="animate-spin text-indigo-600" size={40} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 font-sans selection:bg-indigo-100 selection:text-indigo-900">
      {user ? (
        <Dashboard />
      ) : (
        <LandingPage />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ErrorBoundary>
  );
}
