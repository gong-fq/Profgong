
import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI, Modality } from '@google/genai';
import { VOICE_SYSTEM_INSTRUCTION } from '../constants';

// Internal utility functions for audio
function encode(bytes: Uint8Array) {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const VoiceLab: React.FC = () => {
  const [isActive, setIsActive] = useState(false);
  const [transcript, setTranscript] = useState<{ user: string; ai: string }[]>([]);
  const [currentInput, setCurrentInput] = useState('');
  const [currentOutput, setCurrentOutput] = useState('');
  
  const sessionRef = useRef<any>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const startSession = async () => {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      const inputContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: VOICE_SYSTEM_INSTRUCTION,
          speechConfig: {
            // 'Puck' is a mature, professional male voice suitable for the Professor persona.
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            console.log('Voice session opened');
            const source = inputContext.createMediaStreamSource(streamRef.current!);
            const processor = inputContext.createScriptProcessor(4096, 1, 1);
            processor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const int16 = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) {
                int16[i] = inputData[i] * 32768;
              }
              const pcmBlob = {
                data: encode(new Uint8Array(int16.buffer)),
                mimeType: 'audio/pcm;rate=16000',
              };
              sessionPromise.then(s => s.sendRealtimeInput({ media: pcmBlob }));
            };
            source.connect(processor);
            processor.connect(inputContext.destination);
          },
          onmessage: async (msg) => {
            if (msg.serverContent?.inputTranscription) {
              setCurrentInput(prev => prev + msg.serverContent!.inputTranscription!.text);
            }
            if (msg.serverContent?.outputTranscription) {
              setCurrentOutput(prev => prev + msg.serverContent!.outputTranscription!.text);
            }
            if (msg.serverContent?.turnComplete) {
              setTranscript(prev => [...prev, { user: currentInput, ai: currentOutput }]);
              setCurrentInput('');
              setCurrentOutput('');
            }

            const audioBase64 = msg.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (audioBase64 && audioContextRef.current) {
              const ctx = audioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const buffer = await decodeAudioData(decode(audioBase64), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(ctx.destination);
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              sourcesRef.current.add(source);
              source.onended = () => sourcesRef.current.delete(source);
            }

            if (msg.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => s.stop());
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }
          },
          onerror: (e) => console.error('Voice error:', e),
          onclose: () => setIsActive(false),
        }
      });

      sessionRef.current = await sessionPromise;
      setIsActive(true);
    } catch (err) {
      console.error('Failed to start voice lab:', err);
      alert('Could not access microphone or connect to AI.');
    }
  };

  const stopSession = () => {
    if (sessionRef.current) sessionRef.current.close();
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    setIsActive(false);
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 p-6">
      <div className="mb-8 text-center max-w-2xl mx-auto">
        <h2 className="text-3xl font-bold serif mb-2 text-slate-800">Professor Gong's Voice Lab</h2>
        <p className="text-slate-600 italic">"Good day, sir. Shall we polish your English today?"</p>
      </div>

      <div className="flex-1 overflow-y-auto space-y-4 mb-6">
        {transcript.length === 0 && !isActive && (
          <div className="h-full flex flex-col items-center justify-center opacity-40">
            <svg className="w-24 h-24 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            </svg>
            <p className="text-xl font-medium">Ready to converse with the Professor?</p>
          </div>
        )}
        
        {transcript.map((t, i) => (
          <div key={i} className="space-y-2">
            <div className="flex justify-end"><span className="bg-indigo-100 text-indigo-800 p-3 rounded-2xl rounded-tr-none text-sm max-w-[80%] shadow-sm">{t.user}</span></div>
            <div className="flex justify-start"><span className="bg-white border border-slate-200 text-slate-800 p-3 rounded-2xl rounded-tl-none text-sm max-w-[80%] shadow-sm">{t.ai}</span></div>
          </div>
        ))}

        {isActive && (
          <div className="space-y-2 animate-pulse">
             {currentInput && <div className="flex justify-end"><span className="bg-indigo-50 text-indigo-400 p-3 rounded-2xl text-sm italic">{currentInput}...</span></div>}
             {currentOutput && <div className="flex justify-start"><span className="bg-white text-slate-400 p-3 rounded-2xl text-sm italic">Professor Gong is responding...</span></div>}
          </div>
        )}
      </div>

      <div className="flex justify-center items-center py-6 bg-white border-t border-slate-100 rounded-2xl shadow-inner">
        {!isActive ? (
          <button
            onClick={startSession}
            className="group relative flex items-center justify-center w-24 h-24 bg-indigo-600 rounded-full text-white shadow-xl hover:bg-indigo-700 transition-all hover:scale-110 active:scale-95"
          >
            <div className="absolute inset-0 bg-indigo-400 rounded-full animate-ping opacity-20 group-hover:opacity-40"></div>
            <svg className="w-10 h-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            </svg>
          </button>
        ) : (
          <div className="flex flex-col items-center space-y-4">
             <div className="flex space-x-2">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="w-1 bg-indigo-600 rounded-full animate-[bounce_1s_infinite]" style={{ height: '24px', animationDelay: `${i * 0.1}s` }}></div>
                ))}
             </div>
             <button
              onClick={stopSession}
              className="bg-red-500 text-white px-8 py-3 rounded-full font-bold shadow-lg hover:bg-red-600 transition-all flex items-center space-x-2"
            >
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8 7a1 1 0 00-1 1v4a1 1 0 001 1h4a1 1 0 001-1V8a1 1 0 00-1-1H8z" clipRule="evenodd" />
              </svg>
              <span>End Consultation</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default VoiceLab;
