
export interface Message {
  id: string;
  role: 'user' | 'min';
  text: string;
  timestamp: Date;
}

export type MoodType = 'Happy' | 'Okay' | 'Sad' | 'Tired';
export type UserGender = 'Grandfather' | 'Grandmother';
export type VoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export interface VoicePreference {
  id: string;
  label: string;
  voice: VoiceName;
}

export interface Alarm {
  id: string;
  type: 'Medication' | 'Schedule';
  time: string; // HH:mm
  title: string;
  daysOfWeek?: number[]; // 0 (Sun) to 6 (Sat)
  date?: string; // YYYY-MM-DD
}

export interface MoodRecord {
  mood: MoodType;
  timestamp: string;
}

export interface ActivityItem {
  id: string;
  label: string;
  points: number;
  icon: string;
}

export interface DailyActivityRecord {
  date: string;
  score: number;
  selectedIds: string[];
}

export interface ChatSession {
  id: string;
  startTime: Date;
  messages: Message[];
  moodAtStart: MoodType | null;
}

export interface UserMemory {
  facts: string[];
  preferences: string[];
  moodHistory: MoodRecord[];
  gender: UserGender;
  voices: VoicePreference[];
  selectedVoiceId: string;
  customVoiceLabel?: string;
  customVoiceAudio?: string; // Base64 encoded recorded voice
  alarms: Alarm[];
  activityHistory: DailyActivityRecord[];
  profileImageUrl: string;
  chatHistory: ChatSession[]; // 대화 기록 "데이터베이스"
}

export enum ConnectionStatus {
  DISCONNECTED = 'DISCONNECTED',
  CONNECTING = 'CONNECTING',
  CONNECTED = 'CONNECTED',
  ERROR = 'ERROR'
}
