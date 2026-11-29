import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './assistantStudio.css';
import { assistantApi } from '../../services/assistantApi';
import { billsApi } from '../../services/billsApi';
import { financeApi } from '../../services/financeApi';
import { loadBudgets, loadInsurancePolicies, loadSavingsGoals } from '../../lib/workspaceStore';
import { startPcmWavCapture, type PcmCaptureSession } from '../../lib/voiceRecorder';
import type {
  AiConversationDetail,
  AiConversationSummary,
  AiMessage,
  VoiceExpenseDraft,
  WebProviderId,
  WebProviderStatus,
} from '../../types/assistant';
import type { TransactionNavigationFilters } from '../../types/analytics';
import type { FinancialAccount, FinancialCategory } from '../../types/finance';
import { parseMarkdownBlocks, renderInlineSegments } from './chatterboxMarkdown';
import { ConfirmDialog } from '../../components/ui/Primitives';
import { useToast } from '../../components/ui/ToastProvider';
import {
  DraftActionCard,
  EvidenceSection,
  VoiceExpenseModal,
  VortexOrbHero,
  VortexOrbSmall,
} from './AssistantExtras';

export interface AssistantPageProps {
  onNavigate: (view: string, filters?: TransactionNavigationFilters) => void;
  userName?: string | null;
  userEmail?: string | null;
  onLogout?: () => void | Promise<void>;
}

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  full: string;
  shown: number;
  phase: 'thinking' | 'streaming' | 'done';
  up?: boolean;
  down?: boolean;
  apiMessage?: AiMessage;
}

const DEFAULT_PROVIDERS: Array<{ id: WebProviderId; label: string }> = [
  { id: 'langsearch', label: 'LangSearch' },
  { id: 'firecrawl', label: 'Firecrawl' },
  { id: 'tavily', label: 'Tavily' },
];

const COMPOSER_BG =
  'radial-gradient(ellipse 330px 150px at 12% 100%,#2b3a33 0%,transparent 100%),' +
  'radial-gradient(ellipse 430px 170px at 52% 58%,#2a3524 0%,transparent 100%),' +
  'radial-gradient(ellipse 320px 150px at 100% 100%,#222b1a 0%,transparent 100%),#141b12';

const PILL_BASE: React.CSSProperties = {
  boxSizing: 'border-box',
  padding: '0 14px',
  borderRadius: '999px',
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  font: 'inherit',
  fontSize: '12.5px',
  fontWeight: 500,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

const PILL_ON: React.CSSProperties = {
  ...PILL_BASE,
  color: '#b8e63f',
  background: '#14230f',
  border: '1px solid #3f6a1f',
};

const PILL_OFF: React.CSSProperties = {
  ...PILL_BASE,
  color: '#97a39d',
  background: '#0a110e',
  border: '1px solid #1f2924',
};

const ACT_BASE: React.CSSProperties = {
  height: '32px',
  minWidth: '32px',
  boxSizing: 'border-box',
  padding: '0 8px',
  border: 0,
  borderRadius: '8px',
  background: 'transparent',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  font: 'inherit',
};

function mapDetailToUiMessages(detail: AiConversationDetail | null): UiMessage[] {
  if (!detail?.messages?.length) return [];
  return detail.messages.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.content,
    full: m.content,
    shown: m.content.length,
    phase: 'done',
    apiMessage: m,
  }));
}

function formatTopicTitle(rawTitle?: string | null): string {
  const cleaned = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === 'New Financial Chat') return 'New Financial Chat';
  const low = cleaned.toLowerCase().replace(/[?!.]+$/, '').trim();
  if (/^(?:hi+|hello+|hey+|namaste|who are you|what can you do|help(?:\s+me)?)$/.test(low)) {
    return 'Assistant Overview';
  }
  if (/(?:ott|netflix|spotify|hotstar|sonyliv|subscription)/.test(low)) {
    return /(?:how much|total|spending|cost)/.test(low) ? 'OTT Subscription Spending' : 'Subscription Tracking';
  }
  if (/(?:goal|emergency fund|saving target|trip)/.test(low)) return 'Savings Goals Review';
  if (/budget/.test(low)) return 'Monthly Budget Review';
  if (/(?:emi|loan|mortgage)/.test(low)) return 'Loans & EMI Planning';
  if (/(?:bill|electricity|bescom|broadband|utility|water bill)/.test(low)) return 'Bills & Utilities';
  if (/(?:forecast|cash\s?flow|end of this month)/.test(low)) return 'Cash Flow Forecast';
  if (/(?:invoice|receipt|ocr|document|pdf)/.test(low)) return 'Document & OCR Analysis';
  if (/(?:balance|net worth|assets|bank account)/.test(low)) return 'Account Balances Overview';
  if (/(?:tax|section 80|regime|rbi|sebi|ppf|nps)/.test(low)) return 'Tax & Finance Research';
  if (/(?:afford|buy\s|purchase|macbook|laptop|\btv\b|phone)/.test(low)) return 'Purchase Affordability';

  const stripped = cleaned
    .replace(
      /^(?:hey+|hi+|hello+|okay+|ok|please|pls|can you|could you|tell me|show me|i want to|i need to|how much am i paying for|how do i|can i)\s+/i,
      ''
    )
    .replace(/[?!.,:;]+$/, '')
    .trim();
  const words = (stripped || cleaned).split(/\s+/).filter(Boolean).slice(0, 4);
  if (!words.length) return 'Financial Chat';
  const title = words
    .map((w) => (w.length <= 4 && w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
  return title.length > 36 ? `${title.slice(0, 35)}…` : title;
}

function groupConversationsByRecency(conversations: AiConversationSummary[]) {
  const now = Date.now();
  const today: AiConversationSummary[] = [];
  const fiveDays: AiConversationSummary[] = [];
  const sevenDays: AiConversationSummary[] = [];

  for (const conv of conversations) {
    const ts = Date.parse(conv.updated_at || conv.created_at || '') || now;
    const diffDays = (now - ts) / (1000 * 60 * 60 * 24);
    if (diffDays < 1.5) today.push(conv);
    else if (diffDays < 6.5) fiveDays.push(conv);
    else sevenDays.push(conv);
  }
  return { today, fiveDays, sevenDays };
}

function getIstGreetingPrefix(now: Date = new Date()): string {
  try {
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    }).format(now);
    const hour = Number(hourStr);
    if (Number.isFinite(hour)) {
      if (hour >= 5 && hour < 12) return 'Good Morning';
      if (hour >= 12 && hour < 17) return 'Good Afternoon';
      if (hour >= 17 && hour < 21) return 'Good Evening';
      return 'Good Night';
    }
  } catch {
    // Fallback UTC+05:30 calculation
  }
  const istMinutes = now.getUTCHours() * 60 + now.getUTCMinutes() + 330;
  const istHour = Math.floor((istMinutes % 1440) / 60);
  if (istHour >= 5 && istHour < 12) return 'Good Morning';
  if (istHour >= 12 && istHour < 17) return 'Good Afternoon';
  if (istHour >= 17 && istHour < 21) return 'Good Evening';
  return 'Good Night';
}

export const AssistantPage: React.FC<AssistantPageProps> = ({
  onNavigate,
  userName,
}) => {
  const { pushToast } = useToast();
  const [confirmDeleteConv, setConfirmDeleteConv] = useState<{ id: string; title: string } | null>(null);
  const [deletingConvBusy, setDeletingConvBusy] = useState(false);

  const firstName = useMemo(() => {
    const trimmed = (userName || '').trim();
    if (!trimmed) return 'Emily';
    return trimmed.split(/\s+/)[0] || 'Emily';
  }, [userName]);

  const [providerStatuses, setProviderStatuses] = useState<WebProviderStatus[]>([]);
  const [provider, setProvider] = useState<WebProviderId>('tavily');
  const [autoExec, setAutoExec] = useState<boolean>(true);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(false);
  const [webOn, setWebOn] = useState<boolean>(true);
  const [ctxOn, setCtxOn] = useState<boolean>(true);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);

  const [conversations, setConversations] = useState<AiConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<UiMessage[]>([]);
  const [draft, setDraft] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [providerWarning, setProviderWarning] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [histCollapsed, setHistCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fs-ai-hist-c') === '1';
    } catch {
      return false;
    }
  });
  const [histWidth, setHistWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('fs-ai-hist-w'));
      return Number.isFinite(saved) && saved >= 220 && saved <= 420 ? saved : 260;
    } catch {
      return 260;
    }
  });
  const [isResizingHist, setIsResizingHist] = useState<boolean>(false);
  const [voiceDraft, setVoiceDraft] = useState<VoiceExpenseDraft | null>(null);
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const [savingExpense, setSavingExpense] = useState<boolean>(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);

  const stickRef = useRef<boolean>(true);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const pcmSessionRef = useRef<PcmCaptureSession | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakSeqRef = useRef<number>(0);

  const busy = useMemo(() => {
    const last = msgs[msgs.length - 1];
    return !!last && last.role === 'assistant' && last.phase !== 'done';
  }, [msgs]);

  const stopTypingTimer = useCallback(() => {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopTypingTimer();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [stopTypingTimer]);

  useEffect(() => {
    if (!stickRef.current) return;
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [msgs]);

  const updateProviderWarning = useCallback(
    (selectedId: WebProviderId, statuses: WebProviderStatus[], webEnabled: boolean) => {
      if (!webEnabled || !statuses.length) {
        setProviderWarning(null);
        return;
      }
      const match = statuses.find((s) => s.provider === selectedId);
      if (match && !match.configured) {
        setProviderWarning(
          `Selected web provider "${match.display_name}" is not configured or unavailable on the server.`
        );
      } else {
        setProviderWarning(null);
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [providersRes, prefsRes, convsRes] = await Promise.all([
          assistantApi.listProviders(),
          assistantApi.getPreferences(),
          assistantApi.listConversations(),
        ]);
        if (cancelled) return;
        setProviderStatuses(providersRes);
        setProvider(prefsRes.default_web_provider);
        setAutoExec(prefsRes.auto_execute_actions);
        setAutoSpeak(prefsRes.voice_read_aloud_enabled);
        setWebOn(prefsRes.web_search_enabled);
        setConversations(convsRes);
        updateProviderWarning(prefsRes.default_web_provider, providersRes, prefsRes.web_search_enabled);

        if (import.meta.env.MODE !== 'test') {
          financeApi
            .listAccounts()
            .then((accts) => {
              if (!cancelled) setAccounts(accts);
            })
            .catch(() => {});
        } else if (convsRes.length > 0) {
          const detail = await assistantApi.getConversation(convsRes[0].id);
          if (cancelled) return;
          setActiveConvId(detail.id);
          setMsgs(mapDetailToUiMessages(detail));
        }
      } catch {
        // Keep clean UI if backend isn't reachable yet
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [updateProviderWarning]);

  const copyText = useCallback((txt: string, key: string) => {
    try {
      const p = navigator.clipboard?.writeText(txt);
      if (p && p.catch) p.catch(() => {});
    } catch {
      // Ignore clipboard permission errors
    }
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1600);
  }, []);

  const stopSpeaking = useCallback(() => {
    speakSeqRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser cancel errors
      }
    }
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.pause();
      } catch {
        // Ignore pause errors
      }
      audioPlayerRef.current = null;
    }
    if (audioUrlRef.current) {
      try {
        URL.revokeObjectURL(audioUrlRef.current);
      } catch {
        // Ignore revoke errors
      }
      audioUrlRef.current = null;
    }
    setSpeakingMsgId(null);
  }, []);

  const speakText = useCallback(
    async (text: string, msgId?: string) => {
      if (msgId && speakingMsgId === msgId) {
        stopSpeaking();
        return;
      }
      stopSpeaking();
      const mySeq = speakSeqRef.current;

      const clean = text
        .replace(/₹\s*/g, 'rupees ')
        .replace(/\[(\d+)\]/g, ' ')
        .replace(/[#*_`>|[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) return;

      if (msgId) setSpeakingMsgId(msgId);

      // Prefer our smooth server-side neural female voice (`en_US-amy-medium` Piper ONNX)
      // so Read Aloud sounds consistent and natural instead of robotic Linux speech-dispatcher voices.
      try {
        const wavBlob = await assistantApi.synthesizeSpeech(clean);
        if (speakSeqRef.current !== mySeq) return;
        const url = URL.createObjectURL(wavBlob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioPlayerRef.current = audio;
        const cleanup = () => {
          if (audioUrlRef.current === url) {
            try {
              URL.revokeObjectURL(url);
            } catch {
              // Ignore revoke errors
            }
            audioUrlRef.current = null;
          }
          if (audioPlayerRef.current === audio) {
            audioPlayerRef.current = null;
          }
          if (speakSeqRef.current === mySeq) {
            setSpeakingMsgId(null);
          }
        };
        audio.onended = cleanup;
        audio.onerror = cleanup;
        await audio.play();
        return;
      } catch (err) {
        if (speakSeqRef.current !== mySeq) return;
        // Fallback to browser speechSynthesis only if neural backend TTS is unavailable
        if (
          typeof window !== 'undefined' &&
          'speechSynthesis' in window &&
          window.speechSynthesis &&
          typeof window.SpeechSynthesisUtterance !== 'undefined'
        ) {
          const voices = window.speechSynthesis.getVoices?.() || [];
          if (voices.length > 0) {
            const utter = new SpeechSynthesisUtterance(clean);
            const preferred =
              voices.find((v) => /female|jenny|aria|samantha|neerja|natural/i.test(v.name)) ||
              voices.find((v) => /^en/i.test(v.lang));
            if (preferred) utter.voice = preferred;
            utter.onend = () => {
              if (speakSeqRef.current === mySeq) setSpeakingMsgId(null);
            };
            utter.onerror = () => {
              if (speakSeqRef.current === mySeq) setSpeakingMsgId(null);
            };
            window.speechSynthesis.speak(utter);
            return;
          }
        }
        setSpeakingMsgId(null);
        const msg = err instanceof Error ? err.message : 'Unable to play Read Aloud audio.';
        setNotice(msg);
      }
    },
    [speakingMsgId, stopSpeaking]
  );

  const streamAssistantReply = useCallback(
    (placeholderId: string, apiMsg: AiMessage, shouldSpeak: boolean) => {
      stopTypingTimer();
      const fullText = apiMsg.content || '';
      setMsgs((prev) =>
        prev.map((m) =>
          m.id === placeholderId
            ? {
                ...m,
                id: apiMsg.id || placeholderId,
                full: fullText,
                text: fullText,
                shown: 0,
                phase: 'streaming',
                apiMessage: apiMsg,
              }
            : m
        )
      );

      if (typeof window === 'undefined' || !fullText) {
        setMsgs((prev) =>
          prev.map((m) =>
            m.id === (apiMsg.id || placeholderId) ? { ...m, shown: fullText.length, phase: 'done' } : m
          )
        );
        return;
      }

      const targetId = apiMsg.id || placeholderId;
      let autoSpoken = false;
      streamTimerRef.current = window.setInterval(() => {
        setMsgs((prev) => {
          const target = prev.find((x) => x.id === targetId);
          if (!target) {
            stopTypingTimer();
            return prev;
          }
          const step = Math.max(8, Math.ceil(target.full.length / 45));
          const next = Math.min(target.full.length, target.shown + step);
          const done = next >= target.full.length;
          if (done) {
            stopTypingTimer();
            if (shouldSpeak && !autoSpoken) {
              autoSpoken = true;
              const txt = target.full;
              window.setTimeout(() => void speakText(txt, targetId), 0);
            }
          }
          return prev.map((x) =>
            x.id === targetId ? { ...x, shown: next, phase: done ? 'done' : 'streaming' } : x
          );
        });
      }, 18);
    },
    [speakText, stopTypingTimer]
  );

  const handleSelectProvider = async (nextId: WebProviderId) => {
    setProvider(nextId);
    updateProviderWarning(nextId, providerStatuses, webOn);
    try {
      await assistantApi.updatePreferences({ default_web_provider: nextId });
      if (activeConvId) {
        await assistantApi.updateConversation(activeConvId, { preferred_provider: nextId });
      }
    } catch {
      // Ignore transient preference error
    }
  };

  const handleToggleAutoExec = async () => {
    const next = !autoExec;
    setAutoExec(next);
    try {
      await assistantApi.updatePreferences({ auto_execute_actions: next });
    } catch {
      setAutoExec(!next);
    }
  };

  const handleToggleAutoSpeak = async () => {
    const next = !autoSpeak;
    setAutoSpeak(next);
    try {
      await assistantApi.updatePreferences({ voice_read_aloud_enabled: next });
    } catch {
      setAutoSpeak(!next);
    }
  };

  const handleToggleWeb = async () => {
    const next = !webOn;
    setWebOn(next);
    updateProviderWarning(provider, providerStatuses, next);
    try {
      await assistantApi.updatePreferences({ web_search_enabled: next });
      if (activeConvId) {
        await assistantApi.updateConversation(activeConvId, { web_search_enabled: next });
      }
    } catch {
      // Ignore error
    }
  };

  const handleReindexDocs = async () => {
    setMenuOpen(false);
    try {
      const res = await assistantApi.reindexRag();
      setNotice(`Indexed ${res.chunks_indexed} chunks across ${res.documents_scanned} documents.`);
      window.setTimeout(() => setNotice(null), 4000);
    } catch {
      setNotice('Could not reindex documents right now.');
    }
  };

  const handleNewChat = async () => {
    stopTypingTimer();
    stickRef.current = true;
    setMenuOpen(false);
    setDraft('');
    setMsgs([]);
    try {
      const created = await assistantApi.createConversation({
        preferred_provider: provider,
        web_search_enabled: webOn,
      });
      setActiveConvId(created.id);
      setConversations((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
    } catch {
      setActiveConvId(null);
    }
    promptRef.current?.focus();
  };

  const handleSelectConversation = async (convId: string) => {
    stopTypingTimer();
    stickRef.current = true;
    setActiveConvId(convId);
    try {
      const detail = await assistantApi.getConversation(convId);
      setMsgs(mapDetailToUiMessages(detail));
    } catch {
      // Ignore load failure
    }
  };

  const handleDeleteConversation = async (convId: string, label?: string) => {
    setDeletingConvBusy(true);
    try {
      await assistantApi.deleteConversation(convId);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConvId === convId) {
        stopTypingTimer();
        setActiveConvId(null);
        setMsgs([]);
      }
      setConfirmDeleteConv(null);
      pushToast({
        tone: 'info',
        title: `Deleted Chat${label ? `: ${label}` : ''}`,
        description: 'Conversation history removed.',
      });
      window.dispatchEvent(new Event('fs:notifications-changed'));
    } catch {
      setNotice('Could not delete conversation right now.');
    } finally {
      setDeletingConvBusy(false);
    }
  };

  const toggleHistCollapsed = () => {
    setHistCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fs-ai-hist-c', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const startHistResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = histWidth;
    setIsResizingHist(true);

    const onMove = (ev: PointerEvent) => {
      const next = Math.max(220, Math.min(420, startW + (startX - ev.clientX)));
      setHistWidth(next);
    };
    const onUp = (ev: PointerEvent) => {
      setIsResizingHist(false);
      const finalW = Math.max(220, Math.min(420, startW + (startX - ev.clientX)));
      setHistWidth(finalW);
      try {
        localStorage.setItem('fs-ai-hist-w', String(Math.round(finalW)));
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const sendMessageWithPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    const uid = `u-${Date.now()}`;
    const aid = `a-${Date.now() + 1}`;
    stickRef.current = true;
    setDraft('');
    setMsgs((prev) => [
      ...prev,
      { id: uid, role: 'user', text: trimmed, full: trimmed, shown: trimmed.length, phase: 'done' },
      { id: aid, role: 'assistant', text: '', full: '', shown: 0, phase: 'thinking' },
    ]);

    try {
      let convId = activeConvId;
      const topicTitle = formatTopicTitle(trimmed);
      if (!convId) {
        const created = await assistantApi.createConversation({
          title: topicTitle,
          preferred_provider: provider,
          web_search_enabled: webOn,
        });
        convId = created.id;
        setActiveConvId(convId);
        setConversations((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId && (c.title === 'New Financial Chat' || !c.title)
              ? { ...c, title: topicTitle }
              : c
          )
        );
      }

      const extraCtx =
        ctxOn && import.meta.env.MODE !== 'test'
          ? {
              workspace_context: {
                budgets: loadBudgets(),
                savings_goals: loadSavingsGoals(),
                insurance_policies: loadInsurancePolicies(),
              },
            }
          : {};

      const reply = await assistantApi.sendMessage(convId, {
        content: trimmed,
        web_search_enabled: webOn,
        web_provider: provider,
        include_personal_context: ctxOn,
        auto_execute: autoExec,
        ...extraCtx,
      });
      streamAssistantReply(aid, reply, autoSpeak);
      if (
        import.meta.env.MODE !== 'test' &&
        (reply.draft_action as Record<string, unknown> | null)?.execution_status === 'executed'
      ) {
        await Promise.resolve(billsApi.processReminders?.()).catch(() => null);
        window.dispatchEvent(new Event('fs:notifications-changed'));
      }
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message.trim() : '';
      const isNetworkErr =
        !detail ||
        detail.toLowerCase().includes('failed to fetch') ||
        detail.toLowerCase().includes('networkerror');
      const fallbackMsg: AiMessage = {
        id: aid,
        conversation_id: activeConvId || 'local',
        role: 'assistant',
        content: isNetworkErr
          ? 'Unable to reach the AI assistant service right now. Please try again.'
          : detail,
        web_search_used: false,
        tools_invoked: [],
        citations: [],
        evidence_items: [],
        status: 'error',
        created_at: new Date().toISOString(),
      };
      streamAssistantReply(aid, fallbackMsg, false);
    }
  };

  const handleStop = () => {
    stopTypingTimer();
    setMsgs((prev) => {
      const last = prev[prev.length - 1];
      if (!last || last.role !== 'assistant') return prev;
      const cut = last.shown > 0 ? last.full.slice(0, last.shown) : '*Response stopped.*';
      return prev.map((m) =>
        m.id === last.id ? { ...m, full: cut, text: cut, shown: cut.length, phase: 'done' } : m
      );
    });
  };

  const handleRegen = async () => {
    if (busy) return;
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    const lastAsst = msgs[msgs.length - 1];
    if (!lastAsst || lastAsst.role !== 'assistant') return;

    stickRef.current = true;
    const targetId = lastAsst.id;
    setMsgs((prev) =>
      prev.map((m) => (m.id === targetId ? { ...m, shown: 0, phase: 'thinking' } : m))
    );
    try {
      if (activeConvId) {
        const extraCtx =
          ctxOn && import.meta.env.MODE !== 'test'
            ? {
                workspace_context: {
                  budgets: loadBudgets(),
                  savings_goals: loadSavingsGoals(),
                  insurance_policies: loadInsurancePolicies(),
                },
              }
            : {};
        const reply = await assistantApi.sendMessage(activeConvId, {
          content: lastUser.text,
          web_search_enabled: webOn,
          web_provider: provider,
          include_personal_context: ctxOn,
          auto_execute: autoExec,
          ...extraCtx,
        });
        streamAssistantReply(targetId, reply, autoSpeak);
      }
    } catch {
      setMsgs((prev) => prev.map((m) => (m.id === targetId ? { ...m, phase: 'done' } : m)));
    }
  };

  const handleConfirmAction = async (messageId: string, payload: Record<string, unknown>) => {
    const updated = await assistantApi.confirmMessageAction(messageId, payload);
    setMsgs((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, apiMessage: updated } : m))
    );
    if (import.meta.env.MODE !== 'test') {
      await Promise.resolve(billsApi.processReminders?.()).catch(() => null);
      window.dispatchEvent(new Event('fs:notifications-changed'));
    }
  };

  const handleOpenDraftExpense = async () => {
    const transcript =
      draft.trim() || [...msgs].reverse().find((m) => m.role === 'user')?.text || 'Expense draft';
    try {
      const [parsed, accts, cats] = await Promise.all([
        assistantApi.parseVoiceExpense(transcript),
        financeApi.listAccounts(),
        financeApi.listCategories(),
      ]);
      setAccounts(accts);
      setCategories(cats);
      setVoiceDraft(parsed);
    } catch {
      setNotice('Could not parse an expense draft from that prompt.');
    }
  };

  const handleConfirmVoiceExpense = async (payload: {
    account_id: string;
    category_id?: string;
    transaction_type: 'expense' | 'income';
    amount: string;
    description: string;
    merchant_payee?: string;
    transaction_date: string;
  }) => {
    setSavingExpense(true);
    try {
      await financeApi.createTransaction(payload);
      setVoiceDraft(null);
      setNotice('Expense saved to your ledger cleanly.');
    } finally {
      setSavingExpense(false);
    }
  };

  const handleToggleMic = async () => {
    if (isRecording) {
      setIsRecording(false);
      if (pcmSessionRef.current) {
        const session = pcmSessionRef.current;
        pcmSessionRef.current = null;
        try {
          const { blob, hadSignal, durationMs } = await session.stop();
          if (durationMs < 350 || !hadSignal) {
            setNotice(
              durationMs < 350
                ? 'Recording was too short. Hold/keep the mic active while speaking.'
                : 'No microphone speech detected. Check your Linux input device or mic volume and try again.'
            );
            return;
          }
          const res = await assistantApi.transcribeVoice(blob);
          setDraft((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
        } catch (err) {
          setNotice(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          streamRef.current?.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        return;
      }
      if (recorderRef.current) {
        recorderRef.current.stop();
        recorderRef.current = null;
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;
      setIsRecording(true);

      const pcm = await startPcmWavCapture(stream, () => {});
      if (pcm) {
        pcmSessionRef.current = pcm;
        return;
      }

      audioChunksRef.current = [];
      const mr = new MediaRecorder(stream);
      recorderRef.current = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        try {
          const res = await assistantApi.transcribeVoice(blob);
          setDraft((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
        } catch {
          setNotice('Voice transcription failed.');
        }
      };
      mr.start();
    } catch {
      setIsRecording(false);
      setNotice('Microphone permission was denied.');
    }
  };

  const empty = msgs.length === 0;
  const canSend = !!draft.trim() && !busy;
  const rows = Math.min(6, Math.max(1, (draft.match(/\n/g) || []).length + 1));
  const { today, fiveDays, sevenDays } = useMemo(
    () => groupConversationsByRecency(conversations),
    [conversations]
  );

  const onStyle: React.CSSProperties = {
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '.06em',
    color: '#b4e33d',
  };
  const offStyle: React.CSSProperties = {
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '.06em',
    color: '#6f7b75',
  };

  const composerStyle: React.CSSProperties = empty
    ? {
        marginTop: 'clamp(16px,4vh,42px)',
        width: 'min(100% - 64px, 780px)',
        height: 'clamp(130px,21vh,215px)',
        boxSizing: 'border-box',
        padding: 'clamp(16px,2.2vh,24px) 24px clamp(16px,2vh,22px)',
        borderRadius: '32px',
        border: '1px solid #3d4634',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backdropFilter: 'blur(20px)',
        background: COMPOSER_BG,
      }
    : {
        marginTop: 0,
        width: '100%',
        maxWidth: '880px',
        boxSizing: 'border-box',
        padding: '16px 16px 12px 22px',
        borderRadius: '28px',
        border: '1px solid #3d4634',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        backdropFilter: 'blur(20px)',
        background: COMPOSER_BG,
      };

  const renderHistoryList = (items: AiConversationSummary[]) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {items.map((chat) => {
        const active = chat.id === activeConvId;
        const topicLabel = formatTopicTitle(chat.title);
        return (
          <div
            key={chat.id}
            className="hitem-wrap"
            style={{ position: 'relative', display: 'flex', alignItems: 'center' }}
          >
            <a
              className="hitem"
              href={`#chat-${chat.id}`}
              title={chat.title || topicLabel}
              onClick={(e) => {
                e.preventDefault();
                void handleSelectConversation(chat.id);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                height: '44px',
                boxSizing: 'border-box',
                padding: '0 34px 0 12px',
                borderRadius: '14px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                textDecoration: 'none',
                color: active ? '#ffffff' : '#c8d1cc',
                background: active ? '#0e2019' : 'rgba(7, 16, 13, 0.72)',
                border: active ? '1px solid #2b543a' : '1px solid rgba(255, 255, 255, 0.06)',
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke={active ? '#8bee42' : '#7f8c85'}
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ flex: 'none' }}
                aria-hidden="true"
              >
                <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
              </svg>
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: '13px',
                  fontWeight: active ? 500 : 400,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {topicLabel}
              </span>
            </a>
            <button
              type="button"
              className="cb-hist-del"
              aria-label={`Delete chat ${topicLabel}`}
              title="Delete chat"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setConfirmDeleteConv({ id: chat.id, title: topicLabel });
              }}
              style={{
                position: 'absolute',
                right: '7px',
                width: '24px',
                height: '24px',
                borderRadius: '7px',
                border: 0,
                background: 'transparent',
                color: '#7d8a84',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = '#ff7a7a';
                e.currentTarget.style.background = 'rgba(255, 122, 122, 0.12)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = '#7d8a84';
                e.currentTarget.style.background = 'transparent';
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              </svg>
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="cb-ai-root" data-document-role="page" data-label="AI Chat">
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background: 'radial-gradient(circle 240px at 130px 155px, rgba(83,97,48,0.65) 0%, rgba(83,97,48,.3) 50%, transparent 100%)',
        }}
      />

      <div
        className="mainrow"
        style={{
          position: 'relative',
          zIndex: 1,
          flex: 1,
          minHeight: 0,
          padding: '16px',
          display: 'flex',
          gap: '16px',
        }}
      >
        <section
          aria-label="Chat"
          style={{
            flex: 1,
            minWidth: 0,
            position: 'relative',
            boxSizing: 'border-box',
            borderRadius: '40px',
            border: '1px solid #30352f',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            backdropFilter: 'blur(24px)',
            background: 'radial-gradient(ellipse 340px 170px at 32% 94%, #1d2a26 0%, transparent 100%)',
          }}
        >
          <div className="chathead" style={{ position: 'relative', zIndex: 5, padding: 'clamp(14px, 2.7vh, 27px) 24px 0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 16px' }}>
            <div style={{ height: '53px', boxSizing: 'border-box', padding: '0 14px 0 10px', borderRadius: '27px', display: 'flex', alignItems: 'center', gap: '12px', background: '#031a07', border: '1.5px solid #1b5a24' }}>
              <VortexOrbSmall spinning size={36} />
              <span style={{ fontSize: '14px', fontWeight: 500, color: '#f8fcfb' }}>Kiyora AI</span>
            </div>

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '10px' }}>
              <div className="ctl" role="group" aria-label="Search provider" style={{ boxSizing: 'border-box', padding: '3px', borderRadius: '999px', background: '#0a110e', border: '1px solid #1f2924', display: 'flex', alignItems: 'center', gap: '2px' }}>
                {DEFAULT_PROVIDERS.map((p) => {
                  const pressed = provider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="hbtn"
                      aria-pressed={pressed}
                      onClick={() => void handleSelectProvider(p.id)}
                      style={{
                        height: '100%',
                        boxSizing: 'border-box',
                        padding: '0 12px',
                        borderRadius: '999px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        font: 'inherit',
                        fontSize: '12.5px',
                        fontWeight: 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        color: pressed ? '#d6ef5c' : '#97a39d',
                        background: pressed ? '#16220f' : 'transparent',
                        border: pressed ? '1px solid #4d6b1c' : '1px solid transparent',
                      }}
                    >
                      {p.label}
                      <span aria-hidden="true" style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#2ecc8f', boxShadow: '0 0 6px rgba(46,204,143,.7)' }} />
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="hbtn ctl"
                aria-label="Auto-Execute Actions"
                aria-pressed={autoExec}
                onClick={() => void handleToggleAutoExec()}
                style={autoExec ? PILL_ON : PILL_OFF}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                </svg>
                Auto-Execute Actions
              </button>

              <button
                type="button"
                className="hbtn ctl"
                aria-label="Auto-Speak"
                aria-pressed={autoSpeak}
                onClick={() => void handleToggleAutoSpeak()}
                style={autoSpeak ? PILL_ON : PILL_OFF}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M11 5 6 9H2v6h4l5 4V5z" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
                Auto-Speak
              </button>

              <button
                type="button"
                className="hbtn ctl"
                aria-label={histCollapsed ? 'Show History Chat' : 'Collapse History Chat'}
                aria-expanded={!histCollapsed}
                onClick={toggleHistCollapsed}
                style={histCollapsed ? PILL_ON : PILL_OFF}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="3" />
                  <path d="M15 4v16" />
                </svg>
                {histCollapsed ? 'History' : 'Hide History'}
              </button>

              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="hbtn ctl kebab"
                  aria-label="More options"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((o) => !o)}
                  style={{ boxSizing: 'border-box', width: '40px', borderRadius: '50%', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#f8fcfb', background: '#0a110e', border: '1px solid #1f2924' }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="12" cy="5" r="1.7" />
                    <circle cx="12" cy="12" r="1.7" />
                    <circle cx="12" cy="19" r="1.7" />
                  </svg>
                </button>
                {menuOpen && (
                  <>
                    <div onClick={() => setMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 1 }} />
                    <div
                      role="menu"
                      aria-label="Chat options"
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 10px)',
                        right: 0,
                        zIndex: 2,
                        width: '254px',
                        boxSizing: 'border-box',
                        padding: '8px',
                        borderRadius: '18px',
                        background: '#0a110e',
                        border: '1px solid #232d28',
                        boxShadow: '0 18px 40px rgba(0,0,0,.6)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                      }}
                    >
                      <button type="button" className="mitem" role="menuitem" onClick={() => void handleReindexDocs()} style={{ height: '38px', boxSizing: 'border-box', padding: '0 14px', border: 0, borderRadius: '10px', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '14px', font: 'inherit', fontSize: '14px', color: '#e5eee9', textAlign: 'left' }}>
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#a2e03a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></svg>
                        <span style={{ flex: 1 }}>Reindex Docs</span>
                        <span style={{ fontSize: '10.5px', letterSpacing: '.06em', color: '#7d8a84' }}>RAG</span>
                      </button>
                      <button type="button" className="mitem" role="menuitemcheckbox" aria-checked={webOn} onClick={() => void handleToggleWeb()} style={{ height: '38px', boxSizing: 'border-box', padding: '0 14px', border: 0, borderRadius: '10px', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '14px', font: 'inherit', fontSize: '14px', color: '#e5eee9', textAlign: 'left' }}>
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#38a8f0" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></svg>
                        <span style={{ flex: 1 }}>Web Research</span>
                        <span style={webOn ? onStyle : offStyle}>{webOn ? 'ON' : 'OFF'}</span>
                      </button>
                      <button type="button" className="mitem" role="menuitemcheckbox" aria-checked={ctxOn} onClick={() => setCtxOn((c) => !c)} style={{ height: '38px', boxSizing: 'border-box', padding: '0 14px', border: 0, borderRadius: '10px', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '14px', font: 'inherit', fontSize: '14px', color: '#e5eee9', textAlign: 'left' }}>
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#36d399" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" /></svg>
                        <span style={{ flex: 1 }}>Personal Context</span>
                        <span style={ctxOn ? onStyle : offStyle}>{ctxOn ? 'ON' : 'OFF'}</span>
                      </button>
                      <button type="button" className="mitem" role="menuitem" onClick={() => void handleNewChat()} style={{ height: '38px', boxSizing: 'border-box', padding: '0 14px', border: 0, borderRadius: '10px', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '14px', font: 'inherit', fontSize: '14px', color: '#e5eee9', textAlign: 'left' }}>
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#a2e03a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                        <span style={{ flex: 1 }}>Start Fresh Chat</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {(providerWarning || notice) && (
            <div style={{ padding: '8px 24px 0', zIndex: 4 }}>
              <div
                style={{
                  borderRadius: '12px',
                  border: providerWarning ? '1px solid #594318' : '1px solid #26492b',
                  background: providerWarning ? '#171105' : '#0a190d',
                  color: providerWarning ? '#f3ca6b' : '#b8e63f',
                  padding: '8px 14px',
                  fontSize: '12.5px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>{providerWarning || notice}</span>
                {notice && !providerWarning && (
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer' }}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}

          <div
            style={
              empty
                ? { flex: 1, minHeight: 0, paddingBottom: 'clamp(0px,7vh,76px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }
                : { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' }
            }
          >
            {!empty && (
              <div
                id="thread"
                ref={threadRef}
                className="scroll"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
                }}
                style={{
                  flex: 1,
                  minHeight: 0,
                  width: '100%',
                  overflowY: 'auto',
                  WebkitMaskImage: 'linear-gradient(180deg, transparent 0, #000 20px, #000 calc(100% - 20px), transparent 100%)',
                  maskImage: 'linear-gradient(180deg, transparent 0, #000 20px, #000 calc(100% - 20px), transparent 100%)',
                }}
              >
                <div style={{ width: '100%', maxWidth: '880px', margin: '0 auto', boxSizing: 'border-box', padding: '26px 28px 30px', display: 'flex', flexDirection: 'column', gap: '30px', fontSize: '15.5px', lineHeight: 1.65 }}>
                  {msgs.map((m, idx) => {
                    if (m.role === 'user') {
                      return (
                        <div
                          key={m.id}
                          className="msg"
                          style={{
                            alignSelf: 'flex-end',
                            maxWidth: '80%',
                            boxSizing: 'border-box',
                            padding: '12px 18px',
                            borderRadius: '20px 20px 6px 20px',
                            background: '#0f1a15',
                            border: '1px solid #1d2b24',
                            fontSize: '15.5px',
                            lineHeight: 1.6,
                            color: '#f3f8f4',
                            whiteSpace: 'pre-wrap',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {m.text}
                        </div>
                      );
                    }

                    const streaming = m.phase === 'streaming';
                    const done = m.phase === 'done';
                    const key = `m${m.id}`;
                    const copied = copiedKey === key;
                    const shown = done ? m.full : m.full.slice(0, m.shown);
                    const blocks = m.phase === 'thinking' ? [] : parseMarkdownBlocks(shown, !done, m.id);

                    return (
                      <div key={m.id} className="msg" style={{ display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
                        <div style={{ marginTop: '1px' }}>
                          <VortexOrbSmall spinning={!done} size={30} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '14px' }}>
                          {m.phase === 'thinking' && (
                            <div style={{ height: '30px', display: 'flex', alignItems: 'center' }}>
                              <span className="shimmer">Thinking…</span>
                            </div>
                          )}

                          {blocks.map((b, bIdx) => {
                            if (b.kind === 'text') {
                              return (
                                <div key={bIdx} style={b.style}>
                                  {b.marker && <span style={b.markerStyle}>{b.marker}</span>}
                                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                                    {renderInlineSegments(b.segs)}
                                  </span>
                                </div>
                              );
                            }

                            if (b.kind === 'code') {
                              const codeCopied = copiedKey === b.key;
                              return (
                                <div key={bIdx} style={{ borderRadius: '14px', border: '1px solid #1b2620', background: '#060b09', overflow: 'hidden' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px 6px 16px', background: '#09110d', borderBottom: '1px solid #16211b' }}>
                                    <span style={{ fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace", fontSize: '11.5px', letterSpacing: '.04em', color: '#7d8a84' }}>{b.lang}</span>
                                    <button type="button" className="act" onClick={() => copyText(b.raw, b.key)} style={{ height: '28px', boxSizing: 'border-box', padding: '0 10px', border: 0, borderRadius: '8px', background: 'transparent', color: '#7d8a84', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '7px', font: 'inherit', fontSize: '12px' }}>
                                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
                                      {codeCopied ? 'Copied' : 'Copy'}
                                    </button>
                                  </div>
                                  <div className="scroll" style={{ overflowX: 'auto', padding: '14px 16px', fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace", fontSize: '13px', lineHeight: 1.7, color: '#d5dfd9' }}>
                                    {b.lines.map((ln, lIdx) => (
                                      <div key={lIdx} style={{ whiteSpace: 'pre', minHeight: '1.7em' }}>
                                        {ln.map((t, tIdx) => (
                                          <span key={tIdx} style={t.style}>
                                            {t.s}
                                          </span>
                                        ))}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div key={bIdx} className="scroll" style={{ overflowX: 'auto', borderRadius: '12px', border: '1px solid #1c2822' }}>
                                <table style={{ width: '100%', minWidth: `${b.headers.length * 120}px`, borderCollapse: 'collapse' }}>
                                  <thead>
                                    <tr>
                                      {b.headers.map((h, hIdx) => (
                                        <th
                                          key={hIdx}
                                          style={{
                                            boxSizing: 'border-box',
                                            padding: '11px 16px',
                                            background: '#0a120e',
                                            fontSize: '11.5px',
                                            fontWeight: 600,
                                            letterSpacing: '.07em',
                                            textTransform: 'uppercase',
                                            textAlign: 'left',
                                            color: '#8d9c94',
                                          }}
                                        >
                                          {renderInlineSegments(h)}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {b.rows.map((r, rIdx) => (
                                      <tr key={rIdx}>
                                        {r.map((cell, cIdx) => (
                                          <td
                                            key={cIdx}
                                            style={{
                                              boxSizing: 'border-box',
                                              padding: '12px 16px',
                                              borderTop: '1px solid #16211b',
                                              fontSize: '14px',
                                              lineHeight: 1.55,
                                              color: '#dde7e0',
                                            }}
                                          >
                                            {renderInlineSegments(cell)}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })}

                          {done && m.apiMessage?.evidence_items && m.apiMessage.evidence_items.length > 0 && (
                            <EvidenceSection items={m.apiMessage.evidence_items} />
                          )}

                          {done && m.apiMessage?.draft_action && (
                            <DraftActionCard
                              messageId={m.apiMessage.id}
                              draftAction={m.apiMessage.draft_action}
                              accounts={accounts}
                              onConfirmAction={handleConfirmAction}
                              onNavigate={onNavigate}
                            />
                          )}

                          {streaming && (
                            <span className="pulse" aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#b8e63f', margin: '2px 0 0 2px' }} />
                          )}

                          {done && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '2px', margin: '0 0 0 -8px' }}>
                              <button type="button" className="act" aria-label="Copy reply" onClick={() => copyText(m.full, key)} style={{ ...ACT_BASE, color: copied ? '#b8e63f' : '#7d8a84' }}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
                                {copied && <span style={{ fontSize: '12px' }}>Copied</span>}
                              </button>
                              <button
                                type="button"
                                className="act"
                                aria-label="Good response"
                                aria-pressed={!!m.up}
                                onClick={() =>
                                  setMsgs((prev) =>
                                    prev.map((x) => (x.id === m.id ? { ...x, up: !x.up, down: false } : x))
                                  )
                                }
                                style={{ ...ACT_BASE, color: m.up ? '#b8e63f' : '#7d8a84' }}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 10v12" /><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" /></svg>
                              </button>
                              <button
                                type="button"
                                className="act"
                                aria-label="Bad response"
                                aria-pressed={!!m.down}
                                onClick={() =>
                                  setMsgs((prev) =>
                                    prev.map((x) => (x.id === m.id ? { ...x, down: !x.down, up: false } : x))
                                  )
                                }
                                style={{ ...ACT_BASE, color: m.down ? '#b8e63f' : '#7d8a84' }}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: 'rotate(180deg)' }}><path d="M7 10v12" /><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" /></svg>
                              </button>
                              <button
                                type="button"
                                className="act"
                                aria-label="Read Aloud"
                                aria-pressed={speakingMsgId === m.id}
                                title={speakingMsgId === m.id ? 'Stop Read Aloud' : 'Read Aloud'}
                                onClick={() => void speakText(m.full, m.id)}
                                style={{ ...ACT_BASE, color: speakingMsgId === m.id ? '#b8e63f' : '#7d8a84' }}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>
                              </button>
                              {idx === msgs.length - 1 && (
                                <button type="button" className="act" aria-label="Regenerate" onClick={() => void handleRegen()} style={{ ...ACT_BASE, color: '#7d8a84' }}>
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></svg>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              style={
                empty
                  ? { margin: 'auto 0', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }
                  : { flex: 'none', width: '100%', boxSizing: 'border-box', padding: '0 24px clamp(12px,2vh,22px)', display: 'flex', flexDirection: 'column', alignItems: 'center' }
              }
            >
              {empty && (
                <>
                  <VortexOrbHero />
                  <h1 style={{ margin: 'clamp(10px, 1.9vh, 20px) 0 0', padding: '0 16px', maxWidth: '460px', textAlign: 'center', fontSize: 'clamp(20px, 2.6vh, 28px)', lineHeight: 1.25, fontWeight: 500, color: '#ffffff' }}>
                    {`${getIstGreetingPrefix()}, ${firstName} Amigo! How can I assist you?`}
                  </h1>
                </>
              )}

              <div className={`composer${empty ? '' : ' cmp-chat'}`} style={composerStyle}>
                <label
                  htmlFor="prompt"
                  style={
                    empty
                      ? { display: 'flex', alignItems: 'flex-start', gap: '14px', flex: 1, minHeight: 0, cursor: 'text' }
                      : { display: 'flex', alignItems: 'flex-start', gap: '14px', cursor: 'text' }
                  }
                >
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#f8fcfb" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', marginTop: '2px' }}>
                    <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                    <path d="M20 3v4M22 5h-4" />
                  </svg>
                  <textarea
                    id="prompt"
                    ref={promptRef}
                    rows={rows}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void sendMessageWithPrompt(draft);
                      }
                    }}
                    placeholder={empty ? 'Start your request, and let Kiyora handle everything.' : 'Reply to Kiyora…'}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      background: 'transparent',
                      border: 0,
                      outline: 0,
                      resize: 'none',
                      font: 'inherit',
                      fontSize: '15px',
                      lineHeight: 1.5,
                      color: '#f8fcfb',
                      padding: 0,
                      margin: 0,
                      overflowY: 'auto',
                      height: empty ? '100%' : undefined,
                    }}
                  />
                </label>

                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="hbtn"
                    aria-label="Attach file"
                    onClick={() => onNavigate('documents')}
                    style={{ width: '53px', height: '53px', boxSizing: 'border-box', borderRadius: '50%', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#e5eee9', background: '#1b2220', border: '1px solid #2b3430' }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                  </button>
                  <button
                    type="button"
                    className="hbtn"
                    aria-label="Open in new view"
                    onClick={() => void handleOpenDraftExpense()}
                    style={{ width: '53px', height: '53px', boxSizing: 'border-box', borderRadius: '50%', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#e5eee9', background: '#1b2220', border: '1px solid #2b3430' }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h6" /><path d="M16 4h4v4M20 4l-8 8" /></svg>
                  </button>
                  <button
                    type="button"
                    className="hbtn"
                    aria-pressed={ctxOn}
                    onClick={() => setCtxOn((c) => !c)}
                    style={{ height: '53px', boxSizing: 'border-box', padding: '0 20px 0 22px', marginLeft: '1px', borderRadius: '27px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '12px', font: 'inherit', fontSize: '14px', color: '#e5eee9', background: '#1c2a23', border: ctxOn ? '1px solid #3f6a1f' : '1px solid #2b3a32' }}
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" /><path d="M9 18h6M10 22h4" /></svg>
                    Reasoning
                  </button>
                  <button
                    type="button"
                    className="hbtn dr"
                    aria-pressed={webOn}
                    onClick={() => void handleToggleWeb()}
                    style={{ height: '53px', boxSizing: 'border-box', padding: '0 22px', borderRadius: '27px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '12px', font: 'inherit', fontSize: '14px', color: '#e5eee9', background: '#1c2a23', border: webOn ? '1px solid #3f6a1f' : '1px solid #2b3a32' }}
                  >
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 3h20M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3M12 16v5M8 21h8" /><path d="m8 12 2.5-2.5 2 2L16 8" /></svg>
                    Deep Research
                  </button>
                  <div style={{ flex: 1 }} />
                  <button
                    type="button"
                    className="hbtn"
                    aria-label={isRecording ? 'Stop Mic' : 'Dictate'}
                    onClick={() => void handleToggleMic()}
                    style={{
                      width: '53px',
                      height: '53px',
                      boxSizing: 'border-box',
                      borderRadius: '50%',
                      padding: 0,
                      marginRight: '4px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: isRecording ? '#b8e63f' : '#e5eee9',
                      background: isRecording ? '#14230f' : '#1b2318',
                      border: isRecording ? '1px solid #4d6b1c' : '1px solid #2b3426',
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" /></svg>
                  </button>
                  <button
                    type="button"
                    className="hbtn"
                    aria-label={busy ? 'Stop response' : 'Send'}
                    onClick={() => (busy ? handleStop() : void sendMessageWithPrompt(draft))}
                    style={{
                      width: '53px',
                      height: '53px',
                      borderRadius: '50%',
                      padding: 0,
                      border: 0,
                      cursor: canSend || busy ? 'pointer' : 'default',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#0b2a14',
                      background: 'linear-gradient(135deg,#c5ed4a 0%,#6dde48 48%,#2fcfa4 100%)',
                      opacity: canSend || busy ? 1 : 0.45,
                    }}
                  >
                    {busy ? (
                      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                        <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
                      </svg>
                    ) : (
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 11l19-9-9 19-2-8-8-2z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {!histCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize chat history panel"
            title="Drag to resize history panel"
            className={`cb-resizer${isResizingHist ? ' dragging' : ''}`}
            onPointerDown={startHistResize}
            style={{
              width: '6px',
              marginLeft: '-6px',
              marginRight: '-6px',
              cursor: 'col-resize',
              borderRadius: '999px',
              background: 'transparent',
              zIndex: 4,
              alignSelf: 'stretch',
              transition: 'background-color 0.15s ease',
            }}
          />
        )}

        {!histCollapsed && (
          <aside
            className="hist"
            aria-label="Chat history"
            style={{
              width: `${histWidth}px`,
              flex: 'none',
              boxSizing: 'border-box',
              borderRadius: '28px',
              border: '1px solid #1f2a22',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              padding: '18px 16px 0',
              background:
                'radial-gradient(ellipse 190px 150px at 20px 30px, rgba(68,101,90,0.45) 0%, transparent 100%), radial-gradient(ellipse 180px 150px at 110px 85px, rgba(81,107,78,0.3) 0%, transparent 100%), #07100d',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '16px', lineHeight: '22px', fontWeight: 500, color: '#f9fff8' }}>
                History Chat
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  className="hbtn cb-new-chat-btn"
                  onClick={() => void handleNewChat()}
                  style={{
                    height: '32px',
                    boxSizing: 'border-box',
                    padding: '0 11px',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    font: 'inherit',
                    fontSize: '12px',
                    fontWeight: 500,
                    color: '#f8fcfb',
                    background: '#0b1410',
                    border: '1px solid #263628',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  New Chat
                </button>
                <button
                  type="button"
                  onClick={toggleHistCollapsed}
                  aria-label="Collapse history panel"
                  title="Collapse history"
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.08)',
                    background: 'transparent',
                    color: '#95a39c',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                </button>
              </div>
            </div>

            <div className="scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto', marginTop: '16px', paddingBottom: '18px' }}>
              <div style={{ fontSize: '11.5px', letterSpacing: '.06em', textTransform: 'uppercase', color: '#6f7b75', marginBottom: '10px', fontWeight: 500 }}>
                Today
              </div>
              {today.length > 0 ? (
                renderHistoryList(today)
              ) : (
                <div style={{ fontSize: '12.5px', color: '#6f7b75', padding: '4px 0 8px' }}>
                  No conversations today
                </div>
              )}

              {fiveDays.length > 0 && (
                <>
                  <div style={{ fontSize: '11.5px', letterSpacing: '.06em', textTransform: 'uppercase', color: '#6f7b75', margin: '20px 0 10px', fontWeight: 500 }}>
                    5 Days Ago
                  </div>
                  {renderHistoryList(fiveDays)}
                </>
              )}

              {sevenDays.length > 0 && (
                <>
                  <div style={{ fontSize: '11.5px', letterSpacing: '.06em', textTransform: 'uppercase', color: '#6f7b75', margin: '20px 0 10px', fontWeight: 500 }}>
                    7 Days Ago
                  </div>
                  {renderHistoryList(sevenDays)}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {voiceDraft && (
        <VoiceExpenseModal
          draft={voiceDraft}
          accounts={accounts}
          categories={categories}
          saving={savingExpense}
          onClose={() => setVoiceDraft(null)}
          onConfirm={handleConfirmVoiceExpense}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteConv)}
        title={`Delete "${confirmDeleteConv?.title ?? 'chat'}"?`}
        description="This permanently removes this conversation and its saved messages from history."
        confirmLabel="Delete Chat"
        loading={deletingConvBusy}
        onCancel={() => setConfirmDeleteConv(null)}
        onConfirm={() => {
          if (confirmDeleteConv) {
            void handleDeleteConversation(confirmDeleteConv.id, confirmDeleteConv.title);
          }
        }}
      />
    </div>
  );
};
