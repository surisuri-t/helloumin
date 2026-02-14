
import React, { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
  isActive: boolean;
  color: string;
}

const AudioVisualizer: React.FC<AudioVisualizerProps> = ({ isActive, color }) => {
  const bars = Array.from({ length: 15 });
  
  return (
    <div className="flex items-center justify-center gap-1 h-12">
      {bars.map((_, i) => (
        <div
          key={i}
          className={`w-1 rounded-full transition-all duration-300 ${color}`}
          style={{
            height: isActive ? `${Math.random() * 100 + 10}%` : '10%',
            opacity: isActive ? 1 : 0.3,
            transitionDelay: `${i * 50}ms`
          }}
        />
      ))}
    </div>
  );
};

export default AudioVisualizer;
