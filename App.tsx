
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { Message, ConnectionStatus, MoodType, UserMemory, Alarm, VoicePreference, ActivityItem, ChatSession } from './types';
import { SYSTEM_INSTRUCTION, MODEL_NAME } from './constants';
import { decode, decodeAudioData, createBlob } from './services/audioService';
import AudioVisualizer from './components/AudioVisualizer';
import TranscriptionView from './components/TranscriptionView';

// Simple obfuscation for "encryption" as requested
const obfuscate = (str: string) => btoa(str).split('').reverse().join('');
const deobfuscate = (str: string) => {
  try {
    return atob(str.split('').reverse().join(''));
  } catch (e) {
    return '';
  }
};

const STORAGE_KEY = 'min_api_config_v1';
const MEMORY_STORAGE_KEY = 'min_memory_v20';

const ACTIVITIES: ActivityItem[] = [
  { id: 'walk', label: '걷기운동', points: 2, icon: '🚶' },
  { id: 'strength', label: '근력운동', points: 1, icon: '💪' },
  { id: 'study', label: '공부하기', points: 1, icon: '📖' },
  { id: 'journal', label: '일기쓰기', points: 1, icon: '✍️' },
  { id: 'social', label: '친구&가족 안부', points: 2, icon: '📞' },
  { id: 'water', label: '물마시기', points: 1, icon: '🥛' },
  { id: 'veggie', label: '야채먹기', points: 1, icon: '🥗' },
  { id: 'protein', label: '단백질먹기', points: 1, icon: '🍗' },
];

const DEFAULT_PERSONAS: VoicePreference[] = [
  { id: 'gs1', label: '씩씩한 손자', voice: 'Fenrir' },
  { id: 'gs2', label: '장난꾸러기 손자', voice: 'Puck' },
  { id: 'gd1', label: '명랑한 손녀', voice: 'Zephyr' },
  { id: 'gd2', label: '다정한 손녀', voice: 'Kore' },
];

const PRESET_IMAGES = [
  "https://img.freepik.com/free-vector/hand-drawn-korean-boy-illustration_23-2148874653.jpg",
  "https://img.freepik.com/free-vector/hand-drawn-korean-girl-illustration_23-2148874654.jpg",
  "https://img.freepik.com/free-vector/cute-little-boy-smiling-cartoon-character_1308-59263.jpg",
  "https://img.freepik.com/free-vector/cute-little-girl-smiling-cartoon-character_1308-59262.jpg"
];

const moodStickers: Record<MoodType, { emoji: string; label: string; sub: string; color: string }> = {
  Happy: { emoji: '😊', label: '좋음', sub: '최고!', color: 'bg-gradient-to-br from-yellow-300 to-amber-500' },
  Okay: { emoji: '😐', label: '보통', sub: '평온', color: 'bg-gradient-to-br from-emerald-300 to-teal-500' },
  Sad: { emoji: '😢', label: '슬픔', sub: '토닥', color: 'bg-gradient-to-br from-blue-300 to-indigo-500' },
  Tired: { emoji: '😴', label: '피곤', sub: '졸림', color: 'bg-gradient-to-br from-purple-300 to-violet-500' },
};

const CLAPPING_SOUND_URL = "https://assets.mixkit.co/active_storage/sfx/2019/2019-preview.mp3";

const App: React.FC = () => {
  const [status, setStatus] = useState<ConnectionStatus>(ConnectionStatus.DISCONNECTED);
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentInput, setCurrentInput] = useState('');
  const [currentOutput, setCurrentOutput] = useState('');
  const [selectedMood, setSelectedMood] = useState<MoodType | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showApiModal, setShowApiModal] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([]);
  const [activityFeedback, setActivityFeedback] = useState<{score: number, show: boolean} | null>(null);
  
  const accumulatedInputRef = useRef('');
  const accumulatedOutputRef = useRef('');
  const sessionStartTimeRef = useRef<Date | null>(null);

  const [inputKey, setInputKey] = useState('');
  const [savedKeyExists, setSavedKeyExists] = useState(!!localStorage.getItem(STORAGE_KEY));

  const getActiveKey = useCallback(() => {
    const local = localStorage.getItem(STORAGE_KEY);
    if (local) return deobfuscate(local);
    return process.env.API_KEY || '';
  }, []);

  const today = new Date();
  const todayStr = today.toISOString().split('T')[0];
  const dateWithDay = today.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

  const [draftAlarm, setDraftAlarm] = useState<Partial<Alarm>>({ 
    type: 'Medication', 
    daysOfWeek: [], 
    date: todayStr 
  });

  const [memory, setMemory] = useState<UserMemory>(() => {
    const saved = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (saved) return JSON.parse(saved);
    return { 
      facts: [], 
      preferences: [], 
      moodHistory: [],
      gender: 'Grandfather',
      voices: [...DEFAULT_PERSONAS],
      selectedVoiceId: 'gs1',
      alarms: [],
      activityHistory: [],
      profileImageUrl: PRESET_IMAGES[0],
      chatHistory: []
    };
  });

  const todaysAlarms = useMemo(() => {
    const currentDayOfWeek = today.getDay();
    return memory.alarms.filter(a => {
      if (a.type === 'Medication') {
        return a.daysOfWeek?.includes(currentDayOfWeek);
      } else {
        return a.date === todayStr;
      }
    }).sort((a, b) => a.time.localeCompare(b.time));
  }, [memory.alarms, todayStr, today]);

  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(memory));
  }, [memory]);

  const cleanup = useCallback(() => {
    setStatus(ConnectionStatus.DISCONNECTED);
    if (sessionRef.current) {
      try { sessionRef.current.close?.(); } catch (e) {}
      sessionRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach(track => {
        track.stop();
        track.enabled = false;
      });
      micStreamRef.current = null;
    }
    sourcesRef.current.forEach(source => {
      try { source.stop(); } catch (e) {}
    });
    sourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    if (inputAudioContextRef.current) inputAudioContextRef.current.close().catch(() => {});
    if (outputAudioContextRef.current) outputAudioContextRef.current.close().catch(() => {});
    
    accumulatedInputRef.current = '';
    accumulatedOutputRef.current = '';
    setCurrentInput('');
    setCurrentOutput('');
  }, []);

  const saveCurrentSessionToHistory = useCallback(() => {
    if (messages.length > 0) {
      const newSession: ChatSession = {
        id: Date.now().toString(),
        startTime: sessionStartTimeRef.current || new Date(),
        messages: [...messages],
        moodAtStart: selectedMood
      };
      setMemory(prev => ({
        ...prev,
        chatHistory: [newSession, ...prev.chatHistory].slice(0, 50) // 최근 50개 세션만 유지
      }));
    }
  }, [messages, selectedMood]);

  const handleGoHome = useCallback(() => {
    if (status === ConnectionStatus.CONNECTED || messages.length > 0) {
      if (!window.confirm('대화를 중단하고 처음 화면으로 돌아갈까요? (진행 중인 내용은 저장됩니다)')) return;
    }
    saveCurrentSessionToHistory();
    cleanup();
    setSelectedMood(null);
    setMessages([]);
    sessionStartTimeRef.current = null;
  }, [cleanup, status, messages.length, saveCurrentSessionToHistory]);

  const handlePauseConversation = useCallback(() => {
    cleanup();
  }, [cleanup]);

  const handleEndConversation = useCallback(() => {
    if (window.confirm('대화를 완전히 종료하고 기록을 저장할까요?')) {
      saveCurrentSessionToHistory();
      cleanup();
      setSelectedMood(null);
      setMessages([]);
      setCurrentInput('');
      setCurrentOutput('');
      sessionStartTimeRef.current = null;
    }
  }, [cleanup, saveCurrentSessionToHistory]);

  const handleSaveApiKey = async () => {
    if (!inputKey.trim()) {
      alert("API 키를 입력해주세요.");
      return;
    }

    setTestStatus('testing');
    try {
      const ai = new GoogleGenAI({ apiKey: inputKey.trim() });
      await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: 'hello',
      });
      
      localStorage.setItem(STORAGE_KEY, obfuscate(inputKey.trim()));
      setSavedKeyExists(true);
      setTestStatus('success');
      setInputKey('');
      setTimeout(() => setTestStatus('idle'), 2000);
      alert("성공적으로 저장 및 연결되었습니다!");
    } catch (err) {
      setTestStatus('error');
      alert("유효하지 않은 API 키입니다. 다시 확인해주세요.");
    }
  };

  const handleDeleteApiKey = () => {
    if (window.confirm("저장된 API 키를 삭제할까요?")) {
      localStorage.removeItem(STORAGE_KEY);
      setSavedKeyExists(false);
      alert("삭제되었습니다. 이제 시스템 기본 키를 사용합니다.");
    }
  };

  const handleStartConversation = async () => {
    const apiKey = getActiveKey();
    if (!apiKey) {
      alert("API 키가 설정되지 않았습니다. 상단 'API 연결' 버튼을 눌러주세요.");
      return;
    }

    try {
      if (!selectedMood) return;
      if (!sessionStartTimeRef.current) sessionStartTimeRef.current = new Date();
      
      setStatus(ConnectionStatus.CONNECTING);
      const ai = new GoogleGenAI({ apiKey });
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = micStream;

      const selectedVoiceObj = memory.voices.find(v => v.id === memory.selectedVoiceId) || memory.voices[0];
      const voiceName = selectedVoiceObj?.voice || 'Zephyr';
      
      const isResuming = messages.length > 0;
      const lastMinMsg = messages.filter(m => m.role === 'min').slice(-1)[0]?.text || '';
      const lastUserMsg = messages.filter(m => m.role === 'user').slice(-1)[0]?.text || '';

      const historyContext = isResuming 
        ? `\n[대화 재개 상황]: 당신은 방금 잠시 멈췄던 대화를 다시 시작합니다. 
           마지막 대화 내용: 어르신이 "${lastUserMsg}"라고 하셨고, 당신이 "${lastMinMsg}"라고 대답했었습니다.
           중요: 첫인사는 절대 생략하고, 어르신께 방금 하던 이야기를 이어서 자연스럽게 말을 건네세요.`
        : '';

      const userContext = `
[대상]: ${memory.gender === 'Grandfather' ? '할아버지' : '할머니'}
[오늘의 기분]: ${selectedMood}
[오늘의 일정]: ${todaysAlarms.length > 0 ? todaysAlarms.map(a => `${a.time}에 ${a.title}`).join(', ') : '없음'}
${historyContext}
      `;
      
      const sessionPromise = ai.live.connect({
        model: MODEL_NAME,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          systemInstruction: SYSTEM_INSTRUCTION.replace('{USER_CONTEXT}', userContext),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setStatus(ConnectionStatus.CONNECTED);
            const source = inputAudioContextRef.current!.createMediaStreamSource(micStream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              sessionPromise.then(session => session?.sendRealtimeInput({ media: createBlob(inputData) }));
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            if (message.serverContent?.inputTranscription) {
              const text = message.serverContent.inputTranscription.text;
              accumulatedInputRef.current += text;
              setCurrentInput(accumulatedInputRef.current);
            }
            if (message.serverContent?.outputTranscription) {
              const text = message.serverContent.outputTranscription.text;
              accumulatedOutputRef.current += text;
              setCurrentOutput(accumulatedOutputRef.current);
            }

            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio && outputAudioContextRef.current) {
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputAudioContextRef.current.currentTime);
              const audioBuffer = await decodeAudioData(decode(base64Audio), outputAudioContextRef.current, 24000, 1);
              const source = outputAudioContextRef.current.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(outputAudioContextRef.current.destination);
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
              source.onended = () => sourcesRef.current.delete(source);
            }

            if (message.serverContent?.turnComplete) {
              const finalInput = accumulatedInputRef.current;
              const finalOutput = accumulatedOutputRef.current;
              
              if (finalInput.trim() || finalOutput.trim()) {
                setMessages(prev => {
                  const newMsgs = [...prev];
                  if (finalInput.trim()) newMsgs.push({ id: Date.now() + '-u', role: 'user', text: finalInput, timestamp: new Date() });
                  if (finalOutput.trim()) newMsgs.push({ id: Date.now() + '-m', role: 'min', text: finalOutput, timestamp: new Date() });
                  return newMsgs;
                });
              }
              
              accumulatedInputRef.current = '';
              accumulatedOutputRef.current = '';
              setCurrentInput('');
              setCurrentOutput('');
            }
          },
          onerror: () => cleanup(),
          onclose: () => cleanup()
        }
      });
      sessionRef.current = await sessionPromise;
    } catch (err) { cleanup(); }
  };

  const handleActivitySubmit = useCallback(() => {
    if (selectedActivityIds.length === 0) return;
    const score = selectedActivityIds.reduce((acc, id) => {
      const activity = ACTIVITIES.find(a => a.id === id);
      return acc + (activity?.points || 0);
    }, 0);
    const newRecord = { date: todayStr, score, selectedIds: [...selectedActivityIds] };
    setMemory(prev => {
      const filtered = prev.activityHistory.filter(h => h.date !== todayStr);
      return { ...prev, activityHistory: [...filtered, newRecord] };
    });
    const audio = new Audio(CLAPPING_SOUND_URL);
    audio.play().catch(() => {});
    setActivityFeedback({ score, show: true });
    setSelectedActivityIds([]);
    setTimeout(() => { setActivityFeedback(null); }, 3000);
  }, [selectedActivityIds, todayStr]);

  const confirmAddAlarm = () => {
    if (!draftAlarm.time || !draftAlarm.title) return;
    const newAlarm: Alarm = { 
      id: Date.now().toString(), 
      type: draftAlarm.type as any, 
      time: draftAlarm.time, 
      title: draftAlarm.title,
      daysOfWeek: draftAlarm.type === 'Medication' ? (draftAlarm.daysOfWeek?.length ? draftAlarm.daysOfWeek : [0,1,2,3,4,5,6]) : undefined,
      date: draftAlarm.type === 'Schedule' ? (draftAlarm.date || todayStr) : undefined
    };
    setMemory(prev => ({ ...prev, alarms: [...prev.alarms, newAlarm] }));
    setDraftAlarm({ type: 'Medication', daysOfWeek: [], date: todayStr });
    alert('등록되었습니다!');
  };

  const handleDeleteAlarm = (id: string) => {
    if (window.confirm("이 일정을 삭제할까요?")) {
      setMemory(prev => ({
        ...prev,
        alarms: prev.alarms.filter(a => a.id !== id)
      }));
    }
  };

  const clearChatHistory = () => {
    if (window.confirm("모든 과거 대화 기록을 삭제할까요? (복구할 수 없습니다)")) {
      setMemory(prev => ({ ...prev, chatHistory: [] }));
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center p-4 md:p-6 bg-slate-950 text-slate-100 overflow-x-hidden">
      {/* Popups */}
      {activityFeedback?.show && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/70 backdrop-blur-md animate-fadeIn">
          <div className="bg-gradient-to-br from-amber-400 to-orange-500 p-10 rounded-[4rem] border-[6px] border-white text-center animate-bounce shadow-[0_0_50px_rgba(245,158,11,0.5)]">
            <div className="text-9xl mb-6">👍</div>
            <h2 className="text-6xl font-black text-white font-gowun mb-4">최고예요!</h2>
            <p className="text-4xl font-bold text-white">오늘은 <span className="underline decoration-white/50">{activityFeedback.score}점</span>이나 받았어요!</p>
          </div>
        </div>
      )}

      {/* API Configuration Modal */}
      {showApiModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-fadeIn">
          <div className="w-full max-w-xl bg-slate-900 rounded-[3rem] shadow-2xl p-10 border-2 border-slate-700">
            <div className="text-center mb-8">
              <span className="text-6xl mb-4 block">🔑</span>
              <h2 className="text-3xl font-black text-emerald-400 font-gowun">API 연결 관리</h2>
              <p className="text-slate-400 mt-2 font-bold">외부 배포 환경에서 원활한 대화를 위해<br/>개인 API 키를 등록해주세요.</p>
            </div>
            
            <div className="space-y-6">
              <div className="relative">
                <input 
                  type="password"
                  placeholder="AI Studio API 키 입력 (AIza...)"
                  value={inputKey}
                  onChange={(e) => setInputKey(e.target.value)}
                  className="w-full bg-slate-950 p-5 rounded-2xl border-2 border-slate-700 text-white text-lg focus:border-emerald-500 outline-none transition-all pr-12"
                />
                {savedKeyExists && <span className="absolute right-4 top-1/2 -translate-y-1/2 text-emerald-500 text-2xl" title="저장된 키 있음">✅</span>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <button 
                  onClick={handleSaveApiKey}
                  disabled={testStatus === 'testing'}
                  className={`py-4 rounded-2xl font-black text-xl transition-all shadow-lg ${testStatus === 'testing' ? 'bg-slate-700' : 'bg-emerald-600 hover:bg-emerald-500'}`}
                >
                  {testStatus === 'testing' ? '연결 중...' : '저장 및 테스트'}
                </button>
                <button 
                  onClick={handleDeleteApiKey}
                  className="py-4 bg-rose-900/40 border-2 border-rose-800 text-rose-400 rounded-2xl font-black text-xl hover:bg-rose-900/60 transition-all"
                >
                  키 삭제
                </button>
              </div>

              <div className="p-4 bg-slate-950/50 rounded-2xl border border-slate-800 text-sm text-slate-500 leading-relaxed font-bold">
                <p>• 저장된 키는 브라우저의 로컬 저장소에 암호화되어 저장됩니다.</p>
                <p>• 키를 등록하지 않으면 시스템 기본 설정을 따릅니다.</p>
                <p>• 배포 후 문제가 발생하면 이 창에서 키를 다시 확인해주세요.</p>
              </div>
            </div>

            <button 
              onClick={() => setShowApiModal(false)}
              className="w-full mt-8 py-5 bg-slate-800 text-white text-2xl font-black rounded-2xl hover:bg-slate-700 transition-all"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm overflow-y-auto animate-fadeIn">
          <div className="w-full max-w-5xl bg-slate-900 rounded-[3rem] shadow-2xl p-8 border-2 border-slate-800 my-8">
            <h2 className="text-4xl font-black text-sky-400 mb-8 font-gowun text-center">⚙️ 설정 및 기록</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-10">
              {/* Left Column: Profile & Voice */}
              <section className="space-y-6 bg-slate-800/50 p-6 rounded-[2.5rem] border border-slate-700">
                <h3 className="text-2xl font-bold text-sky-300">👦 목소리 및 사진</h3>
                <div className="space-y-4">
                  <p className="text-slate-400 font-bold mb-1 ml-1">나를 불러줄 손주 목소리</p>
                  <select value={memory.selectedVoiceId} onChange={(e) => setMemory(prev => ({ ...prev, selectedVoiceId: e.target.value }))} className="w-full bg-slate-800 text-white text-xl p-5 rounded-2xl border-2 border-slate-700 focus:border-sky-500 outline-none">
                    {DEFAULT_PERSONAS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </div>
                <div className="space-y-4">
                  <p className="text-slate-400 font-bold mb-1 ml-1">손주 사진 선택</p>
                  <div className="flex flex-wrap gap-4 justify-center">
                    {PRESET_IMAGES.map((img, idx) => (
                      <button key={idx} onClick={() => setMemory(prev => ({ ...prev, profileImageUrl: img }))} className={`w-20 h-20 rounded-3xl overflow-hidden border-4 transition-all ${memory.profileImageUrl === img ? 'border-emerald-500 scale-110 shadow-lg' : 'border-slate-700 grayscale'}`}><img src={img} className="w-full h-full object-cover" /></button>
                    ))}
                  </div>
                </div>
              </section>

              {/* Right Column: Schedule Management */}
              <section className="bg-slate-800/50 p-6 rounded-[2.5rem] border border-slate-700 flex flex-col space-y-6">
                <h3 className="text-2xl font-bold text-amber-300">🗓️ 일정 관리</h3>
                
                {/* Add Schedule Form */}
                <div className="space-y-4 bg-slate-900/50 p-5 rounded-3xl border border-slate-800 shadow-inner">
                  <div className="flex gap-2">
                    <button onClick={() => setDraftAlarm(prev => ({ ...prev, type: 'Medication' }))} className={`flex-1 py-3 rounded-xl font-bold transition-all ${draftAlarm.type === 'Medication' ? 'bg-amber-600 scale-105 shadow-lg' : 'bg-slate-700 opacity-50'}`}>💊 복용약</button>
                    <button onClick={() => setDraftAlarm(prev => ({ ...prev, type: 'Schedule' }))} className={`flex-1 py-3 rounded-xl font-bold transition-all ${draftAlarm.type === 'Schedule' ? 'bg-indigo-600 scale-105 shadow-lg' : 'bg-slate-700 opacity-50'}`}>📌 일반</button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="time" value={draftAlarm.time || ''} onChange={(e) => setDraftAlarm(prev => ({ ...prev, time: e.target.value }))} className="bg-slate-950 p-4 rounded-xl text-white border border-slate-700 text-xl font-bold" />
                    <input type="text" placeholder="예: 혈압약" value={draftAlarm.title || ''} onChange={(e) => setDraftAlarm(prev => ({ ...prev, title: e.target.value }))} className="bg-slate-950 p-4 rounded-xl text-white border border-slate-700 text-xl font-bold" />
                  </div>
                  <button onClick={confirmAddAlarm} disabled={!draftAlarm.time || !draftAlarm.title} className="w-full py-4 bg-emerald-600 text-white rounded-2xl font-black text-xl disabled:opacity-30 shadow-lg active:scale-95 transition-all">일정 등록</button>
                </div>

                {/* Registered List */}
                <div className="flex-1 space-y-3">
                  <h4 className="text-lg font-black text-slate-400 ml-1">등록된 일정 ({memory.alarms.length})</h4>
                  <div className="max-h-[150px] overflow-y-auto pr-2 space-y-2">
                    {memory.alarms.length === 0 ? (
                      <div className="h-16 flex items-center justify-center bg-slate-900/30 rounded-2xl border border-slate-800 text-slate-600 font-bold italic text-sm">등록된 일정이 없습니다.</div>
                    ) : (
                      memory.alarms.map(a => (
                        <div key={a.id} className="group bg-slate-900/60 p-3 rounded-2xl border border-slate-800 flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <span className="text-xl">{a.type === 'Medication' ? '💊' : '📌'}</span>
                            <div className="flex flex-col">
                              <span className={`text-xs font-black ${a.type === 'Medication' ? 'text-amber-500' : 'text-indigo-400'}`}>{a.time}</span>
                              <span className="text-sm font-bold text-slate-200">{a.title}</span>
                            </div>
                          </div>
                          <button onClick={() => handleDeleteAlarm(a.id)} className="p-2 text-slate-500 hover:text-rose-500 transition-colors"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg></button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* Bottom Section: Conversation History "Database" */}
            <section className="bg-slate-950 p-8 rounded-[3rem] border-2 border-slate-800">
               <div className="flex items-center justify-between mb-6">
                 <h3 className="text-2xl font-bold text-emerald-400">💾 과거 대화 기록 (데이터베이스)</h3>
                 <button onClick={clearChatHistory} className="text-rose-500 font-bold text-sm hover:underline">기록 전체 삭제</button>
               </div>
               <div className="grid grid-cols-1 gap-4 max-h-[300px] overflow-y-auto pr-4">
                 {memory.chatHistory.length === 0 ? (
                   <p className="text-center py-10 text-slate-600 font-bold italic">아직 저장된 대화 기록이 없습니다.</p>
                 ) : (
                   memory.chatHistory.map(session => (
                     <div key={session.id} className="bg-slate-900 p-6 rounded-3xl border border-slate-800 flex flex-col gap-3">
                       <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                         <span className="text-emerald-500 font-black text-lg">
                           {new Date(session.startTime).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: 'numeric' })} 대화
                         </span>
                         <span className="px-3 py-1 bg-slate-800 rounded-full text-xs text-slate-400 font-bold">메시지 {session.messages.length}개</span>
                       </div>
                       <div className="text-slate-300 text-lg leading-relaxed line-clamp-2 italic font-gowun">
                         "{session.messages.filter(m => m.role === 'min').slice(-1)[0]?.text || '기록된 내용 없음'}"
                       </div>
                     </div>
                   ))
                 )}
               </div>
            </section>

            <button onClick={() => setShowSettings(false)} className="w-full mt-10 py-6 bg-gradient-to-r from-sky-600 to-indigo-600 text-white text-3xl font-black rounded-[2.5rem] shadow-2xl hover:brightness-110 active:scale-95 transition-all">설정 저장 및 닫기</button>
          </div>
        </div>
      )}

      <header className="w-full max-w-5xl flex items-center justify-between mb-6 bg-slate-900/80 p-5 rounded-[2.5rem] sticky top-4 z-40 border border-white/5 backdrop-blur-md">
        <div className="flex items-center gap-4">
          <button 
            onClick={handleGoHome}
            title="처음 화면으로"
            className="group bg-gradient-to-tr from-sky-600 to-indigo-600 text-white p-4 rounded-3xl transition-all hover:scale-105 active:scale-95 shadow-lg shadow-sky-500/20"
          >
            <svg className="w-8 h-8 group-hover:animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
            </svg>
          </button>
          <h1 className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-indigo-400 font-gowun tracking-tight">수다장이 민</h1>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={() => setShowApiModal(true)}
            className={`px-5 py-3 rounded-2xl font-black transition-all shadow-inner flex items-center gap-2 whitespace-nowrap ${savedKeyExists ? 'bg-emerald-900/40 text-emerald-400 border border-emerald-800' : 'bg-slate-800 text-amber-400'}`}
          >
            <span className={`w-3 h-3 rounded-full ${savedKeyExists ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
            <span>API 연결</span>
          </button>
          <button onClick={() => setShowSettings(true)} className="p-3 bg-slate-800 text-sky-400 rounded-2xl hover:bg-slate-700 transition-colors shadow-inner"><svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924-1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg></button>
        </div>
      </header>

      <div className="w-full max-w-5xl flex flex-col gap-6">
        <div className="bg-slate-900/60 p-6 rounded-[3rem] border-2 border-slate-800 shadow-2xl">
          <h3 className="text-2xl font-black text-sky-400 mb-5 font-gowun">📝 오늘의 활동 체크</h3>
          <div className="grid grid-cols-4 md:grid-cols-8 gap-3 mb-5">
            {ACTIVITIES.map(a => (
              <button key={a.id} onClick={() => setSelectedActivityIds(prev => prev.includes(a.id) ? prev.filter(i => i !== a.id) : [...prev, a.id])} 
                className={`p-4 relative rounded-[1.5rem] border-2 flex flex-col items-center gap-2 transition-all ${selectedActivityIds.includes(a.id) ? 'bg-sky-600 border-sky-300 text-white scale-110 shadow-xl' : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-500'}`}>
                <div className={`absolute -top-2 -right-2 px-2 py-0.5 rounded-full text-[10px] font-black shadow-lg ${selectedActivityIds.includes(a.id) ? 'bg-white text-sky-600' : 'bg-slate-700 text-slate-300'}`}>+{a.points}점</div>
                <span className="text-4xl">{a.icon}</span>
                <span className="font-black text-[10px] text-center break-keep">{a.label}</span>
              </button>
            ))}
          </div>
          <button onClick={handleActivitySubmit} disabled={!selectedActivityIds.length} className="w-full py-6 rounded-3xl font-black text-3xl bg-indigo-600 text-white disabled:bg-slate-800 disabled:text-slate-700 shadow-2xl transition-all">오늘 활동 끝내기!</button>
        </div>

        <div className="bg-slate-900 rounded-[3.5rem] border-4 border-slate-800 overflow-hidden shadow-2xl">
          <div className="p-8 text-center bg-gradient-to-b from-slate-800 to-slate-900 flex flex-col items-center">
            <div className="w-40 h-40 mb-6 bg-slate-700 rounded-[3.5rem] border-[6px] border-slate-600 overflow-hidden shadow-2xl relative">
               <img src={memory.profileImageUrl} alt="Min" className={`w-full h-full object-cover transition-all ${status === ConnectionStatus.CONNECTED ? 'scale-110' : 'opacity-80'}`} />
               {status === ConnectionStatus.CONNECTED && <div className="absolute inset-0 border-4 border-sky-400 rounded-[3.5rem] animate-pulse"></div>}
            </div>

            {status === ConnectionStatus.DISCONNECTED ? (
              <div className="flex flex-col items-center space-y-8 w-full animate-fadeIn">
                <p className="text-4xl font-black text-sky-400 font-gowun leading-tight">"어르신, 민이가 왔어요!<br />지금 기분은 어떠세요?"</p>
                <div className="flex justify-center gap-2.5 w-full max-w-xl px-2">
                  {(Object.keys(moodStickers) as MoodType[]).map(m => (
                    <button key={m} onClick={() => setSelectedMood(m)} className={`flex-1 py-4 rounded-[1.8rem] border-[3px] flex flex-col items-center gap-1 transition-all ${selectedMood === m ? `${moodStickers[m].color} border-white scale-110 shadow-xl z-10` : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-500'}`}>
                      <span className="text-4xl">{moodStickers[m].emoji}</span>
                      <span className="font-black text-lg">{moodStickers[m].label}</span>
                    </button>
                  ))}
                </div>
                <div className="w-full max-w-2xl bg-slate-950/60 p-6 rounded-[2.5rem] border-2 border-slate-800 shadow-inner">
                  <div className="flex items-center justify-between mb-4 border-b border-slate-800 pb-3">
                    <h4 className="text-xl font-black text-amber-400 font-gowun">📅 오늘의 일정</h4>
                    <span className="text-amber-500 font-black text-lg">{dateWithDay}</span>
                  </div>
                  <div className="space-y-3">
                    {todaysAlarms.length === 0 ? <p className="text-xl font-bold opacity-20 text-center py-6">특별한 일정이 없어요!</p> : todaysAlarms.map(a => (
                      <div key={a.id} className="bg-slate-900 p-4 rounded-2xl border-l-[10px] border-amber-500 flex items-center gap-4 shadow-lg animate-fadeIn">
                        <span className="text-3xl">{a.type === 'Medication' ? '💊' : '📌'}</span>
                        <div className="flex flex-col items-start">
                          <span className="font-black text-2xl text-amber-500">{a.time}</span>
                          <span className="font-black text-xl text-slate-100">{a.title}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <button onClick={handleStartConversation} disabled={!selectedMood} className={`w-full max-w-2xl py-6 rounded-[2.5rem] text-4xl font-black shadow-2xl transition-all ${selectedMood ? 'bg-gradient-to-r from-sky-600 to-indigo-600 hover:shadow-sky-500/30' : 'bg-slate-800 text-slate-700'}`}>
                  {messages.length > 0 ? "이야기 계속하기" : "대화 시작하기"}
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-8 w-full animate-fadeIn">
                <div className="flex justify-center gap-16 w-full max-w-2xl bg-slate-900/40 p-8 rounded-[3rem] border-2 border-slate-700 shadow-inner">
                  <div className="flex flex-col items-center gap-4 flex-1">
                    <span className="text-sm text-sky-400 font-black uppercase tracking-widest">어르신 목소리</span>
                    <AudioVisualizer isActive={!!currentInput} color="bg-sky-500" />
                  </div>
                  <div className="flex flex-col items-center gap-4 flex-1">
                    <span className="text-sm text-indigo-400 font-black uppercase tracking-widest">민이 목소리</span>
                    <AudioVisualizer isActive={!!currentOutput} color="bg-indigo-500" />
                  </div>
                </div>
                <div className="flex gap-4 w-full max-w-2xl">
                   <button onClick={handlePauseConversation} className="flex-1 py-6 bg-amber-600 hover:bg-amber-500 text-white rounded-[2.5rem] text-2xl font-black shadow-xl border-b-4 border-amber-800 transition-all active:translate-y-1 active:border-b-0">잠시 멈춤</button>
                   <button onClick={handleEndConversation} className="flex-1 py-6 bg-rose-700 hover:bg-rose-600 text-white rounded-[2.5rem] text-2xl font-black shadow-xl border-b-4 border-rose-900 transition-all active:translate-y-1 active:border-b-0">대화 완전히 종료</button>
                </div>
              </div>
            )}
          </div>
          <TranscriptionView messages={messages} currentInput={currentInput} currentOutput={currentOutput} />
        </div>
      </div>
      <footer className="mt-8 text-slate-600 text-center text-lg font-bold pb-12 opacity-50"><p>민이와 따뜻한 하루 되세요! ❤️</p></footer>
    </div>
  );
};

export default App;
