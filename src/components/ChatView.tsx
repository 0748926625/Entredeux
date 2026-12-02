import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  CheckCheck,
  Eye,
  EyeOff,
  Info,
  MessageSquarePlus,
  Mic,
  MicOff,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AI_TUTOR, getAiTutorConfig } from '../data/aiTutor';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { VoiceOption } from '../hooks/useSpeech';
import type {
  AiResponseMode,
  ChatMessage,
  Conversation,
  TranslationResult,
  UserProfile,
  VoiceSettings,
} from '../types';
import { sendAiChatApi, transcribeAudioApi, translateMessageApi } from '../utils/api';
import { Avatar } from './Avatar';

interface ChatViewProps {
  currentUserUid: string | null;
  currentProfile: UserProfile | null;
  memberProfiles: UserProfile[];
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (conversationId: string | null) => void;
  onStartSoloTutor: () => Promise<void>;
  onSignIn: () => void;
  enVoices: VoiceOption[];
  frVoices: VoiceOption[];
  voiceSettings: VoiceSettings;
  onUpdateVoiceSettings: (next: VoiceSettings) => Promise<void>;
  onSpeak: (text: string, lang: 'en' | 'fr', overrideVoice?: string) => Promise<void>;
  savedExpressions: Set<string>;
  onSaveVocab: (payload: {
    expression: string;
    translation: string;
    note: string;
    example: string;
    lang: 'en' | 'fr';
    sourcePartnerName: string;
  }) => Promise<void>;
  initialDraft?: string;
  onConsumeInitialDraft?: () => void;
}

interface SpeechRecognitionAlternative {
  transcript: string;
}
interface SpeechRecognitionResult {
  0: SpeechRecognitionAlternative;
}
interface SpeechRecognitionEvent {
  results: ArrayLike<SpeechRecognitionResult>;
}
interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return ts;
  if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof ts === 'object' && ts !== null) {
    const maybeTs = ts as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      return maybeTs.toDate();
    }
    const secs = typeof maybeTs.seconds === 'number' ? maybeTs.seconds : maybeTs._seconds;
    if (typeof secs === 'number') {
      return new Date(secs * 1000);
    }
  }
  return null;
}

function formatMessageTime(ts: unknown): string {
  const d = toDateObj(ts);
  if (!d) return '';
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function formatSidebarTime(ts: unknown): string {
  const d = toDateObj(ts);
  if (!d) return '';
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'Hier';
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}

function formatDateSeparator(ts: unknown): string {
  const d = toDateObj(ts) ?? new Date();
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) return "Aujourd'hui";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'Hier';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function getDayKey(ts: unknown): string {
  const d = toDateObj(ts) ?? new Date();
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function ChatView({
  currentUserUid,
  currentProfile,
  memberProfiles,
  conversations,
  activeConversationId,
  onSelectConversation,
  onStartSoloTutor,
  onSignIn,
  enVoices,
  frVoices,
  voiceSettings,
  onUpdateVoiceSettings,
  onSpeak,
  savedExpressions,
  onSaveVocab,
  initialDraft,
  onConsumeInitialDraft,
}: ChatViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [preview, setPreview] = useState<TranslationResult | null>(null);
  const [previewSourceText, setPreviewSourceText] = useState('');
  const [translating, setTranslating] = useState(false);
  const [sending, setSending] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [error, setError] = useState('');
  const [revealedNativeIds, setRevealedNativeIds] = useState<Record<string, boolean>>({});
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});
  const [showVoiceBar, setShowVoiceBar] = useState(false);
  const [showIcebreakers, setShowIcebreakers] = useState(false);

  // Mic dictation state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const initialLoadDoneRef = useRef<string | null>(null);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const autoPlayTimerRef = useRef<number | null>(null);

  const userNativeLang = currentProfile?.nativeLanguage ?? 'fr';
  const targetLang: 'en' | 'fr' = userNativeLang === 'fr' ? 'en' : 'fr';

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const m of memberProfiles) map.set(m.uid, m);
    return map;
  }, [memberProfiles]);

  const getPartnerDisplay = (conv: Conversation) => {
    if (conv.isAiPartner) {
      const tutor = getAiTutorConfig(conv.aiPartnerId);
      return {
        name: tutor.name,
        avatar: '',
        subtitle: tutor.subtitle,
        isTutor: true,
        tutor,
      };
    }
    const otherUid =
      conv.participantA === currentUserUid ? conv.participantB : conv.participantA;
    const member = memberMap.get(otherUid);
    return {
      name: member?.firstName ?? 'Membre EntreDeux',
      avatar: member?.photoDataUrl ?? '',
      subtitle: member
        ? `${member.nativeLanguage === 'en' ? 'Anglophone' : 'Francophone'} · ${member.city}`
        : 'Membre EntreDeux',
      isTutor: false,
      tutor: null,
    };
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => {
      const info = getPartnerDisplay(conv);
      return (
        info.name.toLowerCase().includes(q) ||
        conv.lastMessagePreviewEn.toLowerCase().includes(q) ||
        conv.lastMessagePreviewFr.toLowerCase().includes(q)
      );
    });
  }, [conversations, searchQuery, memberMap, currentUserUid]);

  useEffect(() => {
    if (initialDraft && activeConversationId) {
      setDraft(initialDraft);
      setPreview(null);
      onConsumeInitialDraft?.();
    }
  }, [initialDraft, activeConversationId, onConsumeInitialDraft]);

  // Auto-resize composer textarea like WhatsApp
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [draft]);

  // Subscribe to messages for active conversation
  useEffect(() => {
    if (autoPlayTimerRef.current) {
      window.clearTimeout(autoPlayTimerRef.current);
      autoPlayTimerRef.current = null;
    }

    if (!currentUserUid || !activeConversationId) {
      setMessages([]);
      initialLoadDoneRef.current = null;
      knownMessageIdsRef.current = new Set();
      return;
    }

    initialLoadDoneRef.current = null;
    knownMessageIdsRef.current = new Set();
    setRevealedNativeIds({});
    setExpandedNotes({});
    setError('');

    const path = `conversations/${activeConversationId}/messages`;
    const q = query(
      collection(db, path),
      where('participantIds', 'array-contains', currentUserUid),
      orderBy('createdAt', 'asc')
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded: ChatMessage[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ChatMessage, 'id'>),
        }));

        if (initialLoadDoneRef.current !== activeConversationId) {
          initialLoadDoneRef.current = activeConversationId;
          knownMessageIdsRef.current = new Set(loaded.map((m) => m.id));
          setMessages(loaded);
          return;
        }

        // Detect newly arrived incoming messages from interlocutor
        const newlyReceived: ChatMessage[] = [];
        for (const msg of loaded) {
          if (!knownMessageIdsRef.current.has(msg.id)) {
            knownMessageIdsRef.current.add(msg.id);
            if (msg.senderId !== currentUserUid) {
              newlyReceived.push(msg);
            }
          }
        }

        setMessages(loaded);

        if (newlyReceived.length > 0 && voiceSettings.autoPlay) {
          const latestIncoming = newlyReceived[newlyReceived.length - 1];
          const textToSpeak =
            targetLang === 'en' ? latestIncoming.textEn : latestIncoming.textFr;
          const voiceToUse =
            targetLang === 'en' ? voiceSettings.enVoice : voiceSettings.frVoice;

          if (autoPlayTimerRef.current) {
            window.clearTimeout(autoPlayTimerRef.current);
          }
          // Speak newly received message automatically 1.5 seconds after arrival
          autoPlayTimerRef.current = window.setTimeout(() => {
            void onSpeak(textToSpeak, targetLang, voiceToUse);
          }, 1500);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );

    return () => {
      unsubscribe();
      if (autoPlayTimerRef.current) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
    };
  }, [
    activeConversationId,
    currentUserUid,
    targetLang,
    voiceSettings.autoPlay,
    voiceSettings.enVoice,
    voiceSettings.frVoice,
    onSpeak,
  ]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, aiThinking]);

  const handlePreview = async () => {
    const clean = draft.trim();
    if (!clean) return;
    setError('');
    setTranslating(true);
    try {
      const result = await translateMessageApi({
        text: clean,
        senderNativeLang: userNativeLang,
      });
      setPreview(result);
      setPreviewSourceText(clean);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la traduction.');
    } finally {
      setTranslating(false);
    }
  };

  const handleSend = async () => {
    if (!currentUserUid || !activeConversation) return;
    const clean = draft.trim();
    if (!clean || sending) return;

    setError('');
    setSending(true);

    try {
      const translation =
        preview && previewSourceText === clean
          ? preview
          : await translateMessageApi({
              text: clean,
              senderNativeLang: userNativeLang,
            });

      const messagesPath = `conversations/${activeConversation.id}/messages`;
      const msgPayload = {
        participantIds: activeConversation.participantIds,
        senderId: currentUserUid,
        senderType: 'user' as const,
        originalLang: translation.detectedLang,
        originalText: clean,
        textFr: translation.textFr,
        textEn: translation.textEn,
        note: translation.note,
        keyExpression: translation.keyExpression,
        keyExpressionMeaning: translation.keyExpressionMeaning,
        keyExpressionExample: translation.keyExpressionExample,
        createdAt: serverTimestamp(),
      };

      try {
        await addDoc(collection(db, messagesPath), msgPayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, messagesPath);
      }

      const convPath = `conversations/${activeConversation.id}`;
      try {
        await updateDoc(doc(db, 'conversations', activeConversation.id), {
          lastMessagePreviewEn: translation.textEn.slice(0, 280),
          lastMessagePreviewFr: translation.textFr.slice(0, 280),
          lastSenderId: currentUserUid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, convPath);
      }

      setDraft('');
      setPreview(null);
      setPreviewSourceText('');
      setShowIcebreakers(false);

      // Speak sent message aloud immediately in target language
      if (voiceSettings.autoPlay) {
        const spokenText = targetLang === 'en' ? translation.textEn : translation.textFr;
        const preferredVoice =
          targetLang === 'en' ? voiceSettings.enVoice : voiceSettings.frVoice;
        void onSpeak(spokenText, targetLang, preferredVoice);
      }

      // If AI tutor conversation, trigger AI reply
      if (activeConversation.isAiPartner) {
        const tutor = getAiTutorConfig(activeConversation.aiPartnerId);
        setAiThinking(true);
        try {
          const recentHistory = [
            ...messages.slice(-8).map((m) => ({
              role: (m.senderType === 'ai' ? 'ai' : 'user') as 'user' | 'ai',
              text: m.originalText,
            })),
            { role: 'user' as const, text: clean },
          ];
          const aiReply = await sendAiChatApi({
            partnerId: tutor.id,
            partnerName: tutor.name,
            partnerPersona: tutor.personaPrompt,
            responseMode: activeConversation.aiResponseMode,
            userNativeLang,
            userName: currentProfile?.firstName || 'toi',
            history: recentHistory,
            userMessage: clean,
          });

          const aiMsgPayload = {
            participantIds: activeConversation.participantIds,
            senderId: activeConversation.aiPartnerId || tutor.id,
            senderType: 'ai' as const,
            originalLang: aiReply.originalLang,
            originalText: aiReply.originalText,
            textFr: aiReply.textFr,
            textEn: aiReply.textEn,
            note: aiReply.note,
            keyExpression: aiReply.keyExpression,
            keyExpressionMeaning: aiReply.keyExpressionMeaning,
            keyExpressionExample: aiReply.keyExpressionExample,
            createdAt: serverTimestamp(),
          };

          try {
            await addDoc(collection(db, messagesPath), aiMsgPayload);
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, messagesPath);
          }

          try {
            await updateDoc(doc(db, 'conversations', activeConversation.id), {
              lastMessagePreviewEn: aiReply.textEn.slice(0, 280),
              lastMessagePreviewFr: aiReply.textFr.slice(0, 280),
              lastSenderId: activeConversation.aiPartnerId || tutor.id,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, convPath);
          }
        } finally {
          setAiThinking(false);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’envoi du message.');
    } finally {
      setSending(false);
    }
  };

  const handleModeChange = async (mode: AiResponseMode) => {
    if (!activeConversation || !activeConversation.isAiPartner) return;
    try {
      await updateDoc(doc(db, 'conversations', activeConversation.id), {
        aiResponseMode: mode,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${activeConversation.id}`);
    }
  };

  const startFallbackAudioRecorder = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(mediaChunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          setIsRecording(false);
          return;
        }
        setIsTranscribing(true);
        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const audioBase64 = btoa(binary);
          const transcript = await transcribeAudioApi({
            audioBase64,
            mimeType,
            languageHint: userNativeLang,
          });
          if (transcript) {
            setDraft((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
            setPreview(null);
          }
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'La transcription audio a échoué.'
          );
        } finally {
          setIsTranscribing(false);
          setIsRecording(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setError('Accès au microphone refusé ou indisponible.');
      setIsRecording(false);
    }
  };

  const toggleMicDictation = () => {
    setError('');
    if (isRecording) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const recognition = new SpeechRec();
        recognition.lang = userNativeLang === 'fr' ? 'fr-FR' : 'en-US';
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;

        recognition.onresult = (event: SpeechRecognitionEvent) => {
          const transcript = event.results?.[0]?.[0]?.transcript?.trim();
          if (transcript) {
            setDraft((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
            setPreview(null);
          }
        };

        recognition.onerror = (ev: { error: string }) => {
          recognitionRef.current = null;
          setIsRecording(false);
          if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
            void startFallbackAudioRecorder();
          }
        };

        recognition.onend = () => {
          recognitionRef.current = null;
          setIsRecording(false);
        };

        recognitionRef.current = recognition;
        recognition.start();
        setIsRecording(true);
        return;
      } catch {
        // Fall through to MediaRecorder fallback
      }
    }

    void startFallbackAudioRecorder();
  };

  if (!currentUserUid) {
    return (
      <div className="max-w-xl mx-auto my-12 p-8 rounded-2xl bg-[#141217] border border-white/[0.08] text-center space-y-4">
        <h2 className="text-3xl font-editorial font-semibold text-white">Discussions bilingues</h2>
        <p className="text-sm text-zinc-400">
          Connecte-toi avec Google pour discuter en temps réel avec les membres inscrits.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white transition-colors"
        >
          Connexion Google
        </button>
      </div>
    );
  }

  const activePartnerInfo = activeConversation ? getPartnerDisplay(activeConversation) : null;

  return (
    <div className="rounded-2xl bg-[#111015] border border-white/[0.08] overflow-hidden grid grid-cols-1 lg:grid-cols-[350px_1fr] h-[calc(100vh-8.5rem)] md:h-[calc(100vh-7.5rem)] min-h-[540px]">
      {/* WhatsApp-style Left Conversations List */}
      <aside
        className={`bg-[#121016] border-r border-white/[0.08] flex flex-col min-h-0 ${
          activeConversation ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Sidebar Top Header */}
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/[0.06] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              name={currentProfile?.firstName || 'Moi'}
              src={currentProfile?.photoDataUrl}
              size="sm"
              className="w-10 h-10"
            />
            <h2 className="text-xl font-editorial font-semibold text-white truncate">
              Discussions
            </h2>
          </div>

          <button
            type="button"
            onClick={() => void onStartSoloTutor()}
            title="S'entraîner avec le Tuteur IA"
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4 text-rose-400" />
            Tuteur IA
          </button>
        </div>

        {/* WhatsApp Search Input */}
        <div className="px-3 py-2.5 border-b border-white/[0.06] shrink-0">
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#1A1720] border border-white/[0.06]">
            <Search className="w-4 h-4 text-zinc-500 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher une discussion..."
              className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="text-zinc-500 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto">
          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center space-y-4">
              <p className="text-xs text-zinc-400 leading-relaxed">
                {searchQuery
                  ? 'Aucune discussion ne correspond à ta recherche.'
                  : 'Aucune discussion pour le moment. Contacte un membre depuis Découvrir ou entraîne-toi avec le Tuteur IA.'}
              </p>
              {!searchQuery && (
                <button
                  type="button"
                  onClick={() => void onStartSoloTutor()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors"
                >
                  Ouvrir le Tuteur IA
                </button>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const info = getPartnerDisplay(conv);
              const isActive = conv.id === activeConversationId;
              const previewText =
                targetLang === 'en'
                  ? conv.lastMessagePreviewEn || 'Nouvelle discussion'
                  : conv.lastMessagePreviewFr || 'New conversation';
              const sentByMe = conv.lastSenderId === currentUserUid;
              const timeLabel = formatSidebarTime(conv.updatedAt);

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
                    isActive ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <Avatar name={info.name} src={info.avatar} size="md" className="w-12 h-12" />
                  <div className="min-w-0 flex-1 py-1 border-b border-white/[0.05]">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {info.name}
                      </span>
                      <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                        {timeLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {sentByMe && (
                        <CheckCheck className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <p className="text-xs text-zinc-400 truncate">{previewText}</p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* WhatsApp-style Right Chat Pane */}
      <section
        className={`flex flex-col min-h-0 bg-[#0A090D] ${
          activeConversation ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {!activeConversation || !activePartnerInfo ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-rose-600/15 border border-rose-500/25 flex items-center justify-center text-rose-300">
              <Send className="w-6 h-6" />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h3 className="text-2xl font-editorial font-semibold text-white">
                EntreDeux Messagerie
              </h3>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Sélectionne une conversation à gauche pour discuter en français ou en anglais avec
                traduction instantanée, lecture vocale et carnet d’expressions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onStartSoloTutor()}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors"
            >
              S’entraîner avec le Tuteur IA
            </button>
          </div>
        ) : (
          <>
            {/* WhatsApp-style Top Bar */}
            <header className="h-16 px-3 sm:px-5 bg-[#15131A] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  aria-label="Retour aux discussions"
                  className="lg:hidden min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-zinc-300 hover:bg-white/10"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar
                  name={activePartnerInfo.name}
                  src={activePartnerInfo.avatar}
                  size="sm"
                  className="w-10 h-10"
                />
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-white truncate leading-tight">
                    {activePartnerInfo.name}
                  </h2>
                  <p className="text-xs text-zinc-400 truncate leading-tight">
                    {aiThinking ? "en train d'écrire…" : activePartnerInfo.subtitle}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeConversation.isAiPartner && (
                  <div className="hidden sm:flex items-center gap-0.5 p-1 rounded-xl bg-[#0B0A0D] border border-white/[0.08]">
                    {(
                      [
                        { id: 'en', label: 'EN' },
                        { id: 'fr', label: 'FR' },
                        { id: 'mix', label: 'Mixte' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => void handleModeChange(mode.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          activeConversation.aiResponseMode === mode.id
                            ? 'bg-rose-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void onUpdateVoiceSettings({
                      ...voiceSettings,
                      autoPlay: !voiceSettings.autoPlay,
                    })
                  }
                  title={voiceSettings.autoPlay ? 'Désactiver la lecture auto' : 'Activer la lecture auto'}
                  className={`min-w-[38px] min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
                    voiceSettings.autoPlay
                      ? 'bg-rose-600/15 text-rose-300'
                      : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                  }`}
                >
                  {voiceSettings.autoPlay ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                  <span className="hidden md:inline">
                    {voiceSettings.autoPlay ? 'Auto' : 'Muet'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowVoiceBar((prev) => !prev)}
                  title="Choisir les voix EN / FR"
                  className={`min-w-[38px] min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
                    showVoiceBar
                      ? 'bg-white/15 text-white'
                      : 'bg-white/[0.05] text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  <span className="hidden sm:inline">Voix</span>
                </button>

                {activePartnerInfo.isTutor && (
                  <button
                    type="button"
                    onClick={() => setShowIcebreakers((prev) => !prev)}
                    title="Idées de sujets"
                    className={`min-w-[38px] min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
                      showIcebreakers
                        ? 'bg-rose-600 text-white'
                        : 'bg-white/[0.05] text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </button>
                )}
              </div>
            </header>

            {/* Voice Selection Bar (Directly accessible from chat header) */}
            {showVoiceBar && (
              <div className="px-4 py-2.5 bg-[#121016] border-b border-white/[0.08] flex flex-wrap items-center gap-3 text-xs shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-zinc-400">Voix EN</span>
                  <select
                    aria-label="Voix anglaise"
                    value={voiceSettings.enVoice}
                    onChange={(e) =>
                      void onUpdateVoiceSettings({ ...voiceSettings, enVoice: e.target.value })
                    }
                    className="max-w-[180px] px-2.5 py-1.5 rounded-lg bg-[#0B0A0D] border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-rose-500"
                  >
                    {enVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-zinc-400">Voix FR</span>
                  <select
                    aria-label="Voix française"
                    value={voiceSettings.frVoice}
                    onChange={(e) =>
                      void onUpdateVoiceSettings({ ...voiceSettings, frVoice: e.target.value })
                    }
                    className="max-w-[180px] px-2.5 py-1.5 rounded-lg bg-[#0B0A0D] border border-white/10 text-xs text-zinc-200 focus:outline-none focus:border-rose-500"
                  >
                    {frVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                {activeConversation.isAiPartner && (
                  <div className="sm:hidden flex items-center gap-1 ml-auto">
                    {(
                      [
                        { id: 'en', label: 'EN' },
                        { id: 'fr', label: 'FR' },
                        { id: 'mix', label: 'Mixte' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => void handleModeChange(mode.id)}
                        className={`px-2 py-1 rounded-lg text-xs font-medium ${
                          activeConversation.aiResponseMode === mode.id
                            ? 'bg-rose-600 text-white'
                            : 'bg-[#0B0A0D] text-zinc-400'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Icebreakers Drawer for Solo Tutor */}
            {showIcebreakers && activePartnerInfo.tutor && (
              <div className="px-4 py-3 bg-[#121016] border-b border-white/[0.08] space-y-2 shrink-0">
                <div className="text-xs font-medium text-zinc-400">Idées pour démarrer :</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {AI_TUTOR.icebreakers.map((ib, idx) => {
                    const text = userNativeLang === 'fr' ? ib.en : ib.fr;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setDraft(text);
                          setPreview(null);
                          setShowIcebreakers(false);
                        }}
                        className="p-2.5 rounded-xl bg-[#0B0A0D] hover:border-rose-500/40 border border-white/[0.08] text-left text-xs text-zinc-200 leading-snug transition-colors"
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* WhatsApp-style Message Wallpaper & Feed */}
            <div
              className="flex-1 overflow-y-auto px-3 sm:px-6 py-4"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(255, 255, 255, 0.04) 1px, transparent 1px)',
                backgroundSize: '22px 22px',
              }}
            >
              {messages.length === 0 && (
                <div className="my-10 mx-auto max-w-md p-4 rounded-2xl bg-[#15131A]/90 border border-white/[0.08] text-center space-y-1.5">
                  <p className="text-xs font-medium text-zinc-200">
                    Discussion avec {activePartnerInfo.name}
                  </p>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {userNativeLang === 'fr'
                      ? 'Écris en français ou en anglais : chaque message est traduit en anglais naturel et lu à voix haute.'
                      : 'Write in English or French: every message is translated into natural French and read aloud.'}
                  </p>
                </div>
              )}

              {messages.map((msg, index) => {
                const isMine = msg.senderId === currentUserUid;
                const prevMsg = index > 0 ? messages[index - 1] : null;
                const sameSenderAsPrev = prevMsg && prevMsg.senderId === msg.senderId;
                const showDateHeader =
                  !prevMsg || getDayKey(prevMsg.createdAt) !== getDayKey(msg.createdAt);

                const primaryText = userNativeLang === 'fr' ? msg.textEn : msg.textFr;
                const nativeText = userNativeLang === 'fr' ? msg.textFr : msg.textEn;
                const showNative = Boolean(revealedNativeIds[msg.id]);
                const showNote = Boolean(expandedNotes[msg.id]);
                const revealLabel =
                  userNativeLang === 'fr'
                    ? showNative
                      ? 'Masquer le français'
                      : 'Afficher en français'
                    : showNative
                      ? 'Masquer l’anglais'
                      : 'Afficher en anglais';

                const expressionKey = msg.keyExpression.trim().toLowerCase();
                const alreadySaved = expressionKey ? savedExpressions.has(expressionKey) : false;
                const msgTime = formatMessageTime(msg.createdAt);

                const bubbleRadius = isMine
                  ? sameSenderAsPrev
                    ? 'rounded-2xl'
                    : 'rounded-2xl rounded-tr-xs'
                  : sameSenderAsPrev
                    ? 'rounded-2xl'
                    : 'rounded-2xl rounded-tl-xs';

                return (
                  <div key={msg.id}>
                    {showDateHeader && (
                      <div className="flex justify-center my-4">
                        <span className="px-3 py-1 rounded-lg bg-[#18161E] border border-white/[0.07] text-[11px] font-medium text-zinc-400">
                          {formatDateSeparator(msg.createdAt)}
                        </span>
                      </div>
                    )}

                    <div
                      className={`flex ${isMine ? 'justify-end' : 'justify-start'} ${
                        sameSenderAsPrev && !showDateHeader ? 'mt-1' : 'mt-3'
                      }`}
                    >
                      <div
                        className={`max-w-[86%] sm:max-w-[70%] px-3.5 pt-2.5 pb-2 space-y-1.5 shadow-sm ${bubbleRadius} ${
                          isMine
                            ? 'bg-[#341422] border border-rose-500/20 text-[#F5F2F4]'
                            : 'bg-[#19171E] border border-white/[0.07] text-[#F5F2F4]'
                        }`}
                      >
                        {/* Primary message text */}
                        <p className="text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap">
                          {primaryText}
                        </p>

                        {/* Revealed native language */}
                        {showNative && (
                          <p className="text-xs text-zinc-300/90 pt-1.5 border-t border-white/[0.08] leading-relaxed">
                            {nativeText}
                          </p>
                        )}

                        {/* Explanatory note */}
                        {showNote && msg.note && (
                          <div className="p-2.5 rounded-xl bg-black/25 text-xs text-zinc-300 leading-relaxed">
                            {msg.note}
                          </div>
                        )}

                        {/* Key Expression */}
                        {msg.keyExpression && (
                          <div className="pt-1.5 mt-1 border-t border-white/[0.07] flex items-center justify-between gap-2">
                            <div className="text-[11px] leading-snug min-w-0">
                              <span className="text-rose-300 font-medium">{msg.keyExpression}</span>
                              {msg.keyExpressionMeaning && (
                                <span className="text-zinc-400"> — {msg.keyExpressionMeaning}</span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={alreadySaved}
                              onClick={() =>
                                void onSaveVocab({
                                  expression: msg.keyExpression,
                                  translation: msg.keyExpressionMeaning || msg.textFr,
                                  note: msg.note,
                                  example: msg.keyExpressionExample || primaryText,
                                  lang: targetLang,
                                  sourcePartnerName: activePartnerInfo.name,
                                })
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium shrink-0 transition-colors ${
                                alreadySaved
                                  ? 'text-zinc-400 cursor-default'
                                  : 'bg-white/[0.07] hover:bg-rose-600/25 text-rose-200'
                              }`}
                            >
                              {alreadySaved ? (
                                <>
                                  <BookmarkCheck className="w-3.5 h-3.5 text-rose-400" />
                                  Enregistré
                                </>
                              ) : (
                                <>
                                  <BookmarkPlus className="w-3.5 h-3.5" />
                                  Carnet
                                </>
                              )}
                            </button>
                          </div>
                        )}

                        {/* Bottom WhatsApp-style action & timestamp footer */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedNativeIds((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                            >
                              {showNative ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                              {revealLabel}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                void onSpeak(
                                  primaryText,
                                  targetLang,
                                  targetLang === 'en'
                                    ? voiceSettings.enVoice
                                    : voiceSettings.frVoice
                                )
                              }
                              className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200 transition-colors"
                            >
                              <Volume2 className="w-3 h-3" />
                              Écouter
                            </button>

                            {msg.note && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedNotes((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                              >
                                <Info className="w-3 h-3" />
                                {showNote ? 'Masquer' : 'Note'}
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1 ml-auto text-[10px] text-zinc-400 tabular-nums">
                            <span>{msgTime}</span>
                            {isMine && <CheckCheck className="w-3.5 h-3.5 text-rose-400" />}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {aiThinking && (
                <div className="flex justify-start mt-3">
                  <div className="px-4 py-2.5 rounded-2xl rounded-tl-xs bg-[#19171E] border border-white/[0.07] text-xs text-zinc-400">
                    {activePartnerInfo.name} écrit…
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* WhatsApp-style Bottom Composer Bar */}
            <div className="px-3 sm:px-4 py-2.5 bg-[#15131A] border-t border-white/[0.08] space-y-2.5 shrink-0">
              {error && (
                <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/30 text-xs text-rose-200">
                  {error}
                </div>
              )}

              {/* Pre-send Translation Preview Banner */}
              {preview && (
                <div className="p-3.5 rounded-2xl bg-[#0B0A0D] border border-rose-500/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-rose-300">
                      Aperçu avant envoi ({targetLang === 'en' ? 'Anglais naturel' : 'Français naturel'})
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreview(null)}
                      aria-label="Fermer l'aperçu"
                      className="text-zinc-400 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-sm text-white leading-relaxed">
                    {targetLang === 'en' ? preview.textEn : preview.textFr}
                  </p>
                  {preview.note && (
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      <span className="text-zinc-300 font-medium">Note : </span>
                      {preview.note}
                    </p>
                  )}
                  {preview.keyExpression && (
                    <p className="text-xs text-rose-200/90">
                      <span className="font-medium">À retenir : </span>
                      {preview.keyExpression} — {preview.keyExpressionMeaning}
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        void onSpeak(
                          targetLang === 'en' ? preview.textEn : preview.textFr,
                          targetLang,
                          targetLang === 'en' ? voiceSettings.enVoice : voiceSettings.frVoice
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Écouter
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSend()}
                      className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
                    >
                      Envoyer
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-end gap-2">
                {/* Rounded WhatsApp Input Box */}
                <div className="flex-1 flex items-end gap-2 px-3.5 py-2 rounded-3xl bg-[#1F1C26] border border-white/[0.08] focus-within:border-rose-500/60 transition-colors">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    maxLength={2000}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (preview && e.target.value.trim() !== previewSourceText) {
                        setPreview(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={
                      userNativeLang === 'fr'
                        ? 'Message (français ou anglais)...'
                        : 'Message (English or French)...'
                    }
                    className="flex-1 max-h-28 py-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none resize-none leading-relaxed"
                  />

                  <button
                    type="button"
                    disabled={!draft.trim() || translating || sending}
                    onClick={() => void handlePreview()}
                    className="px-2.5 py-1 rounded-xl bg-white/[0.06] hover:bg-white/12 disabled:opacity-35 text-[11px] font-medium text-zinc-200 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {translating ? '…' : 'Aperçu'}
                  </button>
                </div>

                {/* Mic Dictation Button */}
                <button
                  type="button"
                  onClick={toggleMicDictation}
                  disabled={isTranscribing || sending}
                  aria-label={isRecording ? 'Arrêter la dictée' : 'Dicter au micro'}
                  title={isRecording ? 'Arrêter la dictée' : 'Dicter au micro'}
                  className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isRecording
                      ? 'bg-rose-600 text-white'
                      : 'bg-[#1F1C26] border border-white/[0.08] text-zinc-300 hover:text-white'
                  }`}
                >
                  {isRecording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>

                {/* Circular WhatsApp Send Button */}
                <button
                  type="button"
                  disabled={!draft.trim() || sending}
                  onClick={() => void handleSend()}
                  aria-label="Envoyer"
                  className="w-11 h-11 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  <Send className="w-5 h-5" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
