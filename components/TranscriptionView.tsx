
import React from 'react';
import { Message } from '../types';

interface TranscriptionViewProps {
  messages: Message[];
  currentInput: string;
  currentOutput: string;
}

const TranscriptionView: React.FC<TranscriptionViewProps> = ({ messages, currentInput, currentOutput }) => {
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, currentInput, currentOutput]);

  return (
    <div 
      ref={scrollRef}
      className="flex-1 overflow-y-auto p-6 space-y-6 bg-slate-900 rounded-2xl shadow-inner min-h-[350px]"
    >
      {messages.map((msg) => (
        <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
          <div className={`max-w-[85%] p-5 rounded-3xl shadow-md ${
            msg.role === 'user' 
              ? 'bg-amber-900/40 text-amber-100 border border-amber-800/50 rounded-tr-none' 
              : 'bg-sky-900/40 text-sky-100 border border-sky-800/50 rounded-tl-none'
          }`}>
            <p className="font-bold text-base mb-2 opacity-70">
              {msg.role === 'user' ? '나 (어르신) 👴' : '민이 👦'}
            </p>
            <p className="font-gowun text-2xl leading-relaxed font-medium">{msg.text}</p>
          </div>
        </div>
      ))}
      
      {(currentInput || currentOutput) && (
        <div className="space-y-4">
          {currentInput && (
            <div className="flex justify-end italic opacity-80 animate-pulse">
               <div className="bg-slate-800 p-4 rounded-2xl text-xl font-medium border-2 border-dashed border-slate-600 text-slate-300">듣고 있어요: {currentInput}</div>
            </div>
          )}
          {currentOutput && (
            <div className="flex justify-start italic opacity-80 animate-pulse">
               <div className="bg-sky-950/50 p-4 rounded-2xl text-xl font-medium border-2 border-dashed border-sky-800 text-sky-300">민이가 말하는 중...</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TranscriptionView;
