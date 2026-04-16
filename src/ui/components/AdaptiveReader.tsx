/**
 * AdaptiveReader.tsx
 * CORRECTIONS :
 * - Syllabes colorées pour dyslexia ET unknown
 * - Écran de fin avec stats (mots lus, durée)
 * - Timer selon l'âge avec avertissement < 2 min
 * - Bouton "Terminer" sur le dernier paragraphe
 *
 * AMÉLIORATIONS :
 * - Notification de démarrage de la caméra
 * - Curseur de regard en temps réel
 * - Intégration du compteur scientifique de mots
 * - MODE TEST : CTRL+T active le simulateur de regard (test sans caméra)
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useTextAdapter }      from '../hooks/useTextAdapter';
import { useEyeTracking }      from '../hooks/useEyeTracking';
import { useBilingual }        from '../hooks/useBilingual';
import { AdaptationIndicator } from './AdaptationIndicator';
import { ReadingProgress }     from './ReadingProgress';
import { GazeCursor }        from './GazeCursor';
import { CameraNotification } from './CameraNotification';
import { EventBus }            from '../../core/event-bus/EventBus';
import { ScientificWordCounter, calculateReadingMetrics } from '../../core/eye-tracking/ScientificWordCounter';
import { GazeSimulator } from '../../core/eye-tracking/GazeSimulator';
import { eyeTrackerDebugger } from '../../core/eye-tracking/EyeTrackerDebugger';
import type { StudentProfile, TeacherText, AdaptationParams, GazeMetrics } from '../../shared/types';


interface AdaptiveReaderProps {
  profile:       StudentProfile;
  text:          TeacherText;
  sessionId:     string;
  onSessionEnd?: (wordsRead: number, averageDifficulty: number) => void;
  onExit?:       () => void;
  recommendedAdaptations?: Partial<AdaptationParams>;
  hasEyeConsent?: boolean;
  isSaving?:     boolean;
}

// ── Durée max selon l'âge ─────────────────────────────────────────────────────
// 🧪 DÉBUGAGE : Durées réduites pour tests rapides (décommenter les vraies durées en production)
function getMaxDuration(age: number): number {
  // Production:
  // if (age <= 7)  return 10 * 60 * 1000;
  // if (age <= 10) return 15 * 60 * 1000;
  // if (age <= 13) return 20 * 60 * 1000;
  // return          30 * 60 * 1000;

  // 🧪 Tests rapides :
  if (age <= 7)  return 1 * 60 * 1000;   // 1 min au lieu de 10
  if (age <= 10) return 2 * 60 * 1000;   // 2 min au lieu de 15
  if (age <= 13) return 3 * 60 * 1000;   // 3 min au lieu de 20
  return          5 * 60 * 1000;          // 5 min au lieu de 30
}

function formatTime(ms: number): string {
  const min = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

// ── Découpage syllabique ──────────────────────────────────────────────────────
function splitSyllablesFr(word: string): string[] {
  const vowels = 'aeiouyàâéèêëîïôùûüœæAEIOUYÀÂÉÈÊËÎÏÔÙÛÜŒÆ';
  const result: string[] = [];
  let current = '';
  for (let i = 0; i < word.length; i++) {
    current += word[i];
    const isVowel         = vowels.includes(word[i]);
    const nextIsConsonant = word[i + 1] && !vowels.includes(word[i + 1]);
    const nextNextIsVowel = word[i + 2] && vowels.includes(word[i + 2]);
    if (isVowel && nextIsConsonant && nextNextIsVowel && current.length > 1) {
      result.push(current);
      current = '';
    }
  }
  if (current) result.push(current);
  return result.length > 1 ? result : [word];
}

const SYLLABLE_COLORS = ['#1D5FA5', '#8B2A8B'];

const Word: React.FC<{ word: string; isDyslexic: boolean; isRTL: boolean }> = ({
  word, isDyslexic, isRTL,
}) => {
  const isAlpha = /\p{L}/u.test(word);
  if (!isDyslexic || !isAlpha) return <span>{word}</span>;
  const syllables = isRTL ? [word] : splitSyllablesFr(word);
  if (syllables.length <= 1) return <span>{word}</span>;
  return (
    <span>
      {syllables.map((syl, i) => (
        <span key={i} style={{ color: SYLLABLE_COLORS[i % 2], fontWeight: 500 }}>{syl}</span>
      ))}
    </span>
  );
};

const ReadingParagraph: React.FC<{
  text: string; isDyslexic: boolean; isRTL: boolean; isActive: boolean;
}> = ({ text, isDyslexic, isRTL, isActive }) => (
  <p style={{
    marginBottom:  'var(--qs-paragraph-spacing, 1em)',
    padding:       '4px 8px 4px 6px',
    borderRadius:  6,
    background:    isActive ? 'rgba(29,158,117,0.07)' : 'transparent',
    borderLeft:    isActive ? '3px solid #1D9E75' : '3px solid transparent',
    transition:    'background 0.3s, border-color 0.3s',
    cursor:        'pointer',
    lineHeight:    'var(--qs-line-height)',
    wordSpacing:   'var(--qs-word-spacing)',
    letterSpacing: 'var(--qs-letter-spacing)',
  }}>
    {text.split(/(\s+)/).map((token, i) =>
      /^\s+$/.test(token)
        ? <span key={i}>{token}</span>
        : <Word key={i} word={token} isDyslexic={isDyslexic} isRTL={isRTL} />
    )}
  </p>
);

// ── Écran démarrage ───────────────────────────────────────────────────────────
const StartScreen: React.FC<{
  title: string; profile: StudentProfile; hasConsent: boolean; onStart: () => void;
}> = ({ title, profile, hasConsent, onStart }) => {
  const minutes = Math.floor(getMaxDuration(profile.age) / 60000);
  return (
    <div style={{ textAlign: 'center', padding: '4rem 2rem', maxWidth: 480, margin: '0 auto' }}>
      <div style={{
        width: 72, height: 72, borderRadius: 16, background: '#E1F5EE',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 32, marginBottom: '1.5rem',
      }}>📖</div>
      <h2 style={{ fontSize: '1.4rem', fontWeight: 600, color: '#085041', marginBottom: '0.5rem' }}>
        {title}
      </h2>
      <p style={{ color: '#888780', fontSize: '0.9rem', marginBottom: '2rem', lineHeight: 1.6 }}>
        Bonjour {profile.name} ! Installe-toi confortablement.
      </p>
      <div style={{
        padding: '0.75rem 1rem',
        background: hasConsent ? '#E1F5EE' : '#F1EFE8',
        borderRadius: 10, fontSize: '0.82rem',
        color: hasConsent ? '#085041' : '#5F5E5A',
        marginBottom: '1.5rem', lineHeight: 1.5,
      }}>
        {hasConsent
          ? '📷 La caméra va s\'activer pour suivre ta lecture.'
          : '📖 Mode sans caméra — l\'app s\'adapte quand même.'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: '2rem' }}>
        {[
          { icon: '💡', text: 'Bonne lumière' },
          { icon: '📐', text: 'Écran droit' },
          { icon: `⏱️`, text: `Max ${minutes} min` },
        ].map(tip => (
          <div key={tip.text} style={{
            background: '#F8F7F4', borderRadius: 10,
            padding: '0.75rem 0.5rem', fontSize: '0.78rem', color: '#5F5E5A',
          }}>
            <div style={{ fontSize: 18, marginBottom: 4 }}>{tip.icon}</div>
            {tip.text}
          </div>
        ))}
      </div>
      <button
        onClick={onStart}
        style={{
          width: '100%', padding: '1rem', background: '#1D9E75',
          color: '#fff', border: 'none', borderRadius: 14,
          fontSize: '1.1rem', fontWeight: 600, cursor: 'pointer',
        }}
        onMouseEnter={e => (e.currentTarget.style.background = '#0F6E56')}
        onMouseLeave={e => (e.currentTarget.style.background = '#1D9E75')}
      >
        Commencer la lecture →
      </button>
    </div>
  );
};

// ── Écran de fin ──────────────────────────────────────────────────────────────
interface EndScreenProps {
  profile:      StudentProfile;
  wordsRead:    number;
  estimatedWords?: number; // Mots estimés par le compteur scientifique
  elapsed:      number;
  reason:       'completed' | 'timeout';
  isSaving?:    boolean;
  onExit:       () => void;
  onSessionEnd: (wordsRead: number) => void;
}

const EndScreen: React.FC<EndScreenProps> = ({
  profile,
  wordsRead,
  estimatedWords = 0,
  elapsed,
  reason,
  isSaving = false,
  onExit,
  onSessionEnd
}) => {
  // État local pour le compte à rebours
  const [countdown, setCountdown] = useState(5);

  // Compte à rebours
  useEffect(() => {
    if (isSaving) {
      // Pendant la sauvegarde, ne pas montrer le compte à rebours
      setCountdown(5);
      return;
    }
    // Démarrer le compte à rebours quand la sauvegarde est terminée
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(c => c - 1), 1000);
      return () => clearTimeout(timer);
    } else {
      // Retour automatique quand le compte à rebours atteint 0
      onExit();
    }
  }, [isSaving, countdown, onExit]);

  // Calculer les stats de lecture
  const minutes = Math.floor(elapsed / 60000);
  // Calculer WPM correctement même pour < 1 min: (mots * 60000) / elapsed en ms
  const wpm = elapsed > 0 ? Math.round((wordsRead * 60000) / elapsed) : 0;
  const confidenceNote = estimatedWords > 0 && Math.abs(estimatedWords - wordsRead) > 10
    ? '(estimation basée sur le suivi oculaire)'
    : '';

  return (
    <div style={{ textAlign: 'center', padding: '4rem 2rem', maxWidth: 480, margin: '0 auto' }}>
      <div style={{
        width: 80, height: 80, borderRadius: '50%', background: '#E1F5EE',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 40, marginBottom: '1.5rem',
      }}>
        {reason === 'completed' ? '🎉' : '⏰'}
      </div>

      <h2 style={{ fontSize: '1.4rem', fontWeight: 600, color: '#085041', marginBottom: '0.5rem' }}>
        {reason === 'completed' ? `Bravo ${profile.name} !` : 'Temps écoulé !'}
      </h2>

      <p style={{ color: '#888780', fontSize: '0.9rem', marginBottom: '2rem', lineHeight: 1.6 }}>
        {reason === 'completed'
          ? 'Tu as lu tout le texte. Excellent travail !'
          : `Tu as lu pendant ${formatTime(elapsed)}. Il est temps de faire une pause !`}
      </p>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12, marginBottom: '2rem' }}>
        {[
          { label: 'Mots lus', value: String(wordsRead), sublabel: confidenceNote },
          { label: 'Temps', value: formatTime(elapsed), sublabel: '' },
          { label: 'Vitesse', value: `${wpm}`, sublabel: 'mots/min' },
        ].map(stat => (
          <div key={stat.label} style={{ background: '#F1EFE8', borderRadius: 12, padding: '1rem' }}>
            <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>{stat.label}</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#085041' }}>{stat.value}</div>
            {stat.sublabel && (
              <div style={{ fontSize: '0.65rem', color: '#B4B2A9', marginTop: 2 }}>{stat.sublabel}</div>
            )}
          </div>
        ))}
      </div>

      {/* Indicateur de sauvegarde */}
      {isSaving ? (
        <div style={{
          padding: '1rem', background: '#E8F4FD',
          borderRadius: 12, marginBottom: '1rem',
          border: '1px solid #B8D4E8',
        }}>
          <div style={{ fontSize: '1.2rem', marginBottom: '0.5rem' }}>⏳</div>
          <div style={{ fontSize: '0.9rem', color: '#1A6B9A', fontWeight: 500 }}>
            Analyse en cours...
          </div>
          <div style={{ fontSize: '0.8rem', color: '#5F8FAA', marginTop: '0.25rem' }}>
            Le système adapte les paramètres pour tes prochaines lectures
          </div>
        </div>
      ) : null}

      {/* Message de pause pour timeout */}
      {reason === 'timeout' && (
        <div style={{
          padding: '0.75rem 1rem', background: '#FFF8E7',
          borderRadius: 10, fontSize: '0.82rem', color: '#633806',
          marginBottom: '1rem', lineHeight: 1.5,
        }}>
          ☕ Prends une pause de 5-10 minutes avant de continuer.
        </div>
      )}

      {/* Bouton retour - toujours visible */}
      <button
        onClick={onExit}
        style={{
          width: '100%', padding: '0.875rem', background: '#1D9E75',
          color: '#fff', border: 'none', borderRadius: 12,
          fontSize: '1rem', fontWeight: 600, cursor: 'pointer',
        }}
      >
        Retour à l'accueil{isSaving ? '' : ` (${countdown}s)`}
      </button>

      {!isSaving && countdown > 0 && (
        <p style={{ fontSize: '0.75rem', color: '#B4B2A9', marginTop: '0.5rem' }}>
          Retour automatique dans {countdown} secondes
        </p>
      )}
    </div>
  );
};

export const AdaptiveReader: React.FC<AdaptiveReaderProps> = ({
  profile, text, sessionId, onSessionEnd, onExit, recommendedAdaptations, hasEyeConsent, isSaving = false,
}) => {
  const containerRef = useRef<HTMLElement>(null);
  const startTimeRef = useRef<number>(0);
  const wordCounterRef = useRef<ScientificWordCounter | null>(null);
  const metricsRef = useRef<GazeMetrics[]>([]);

  const [started,    setStarted]    = useState(false);
  const [ended,      setEnded]      = useState(false);
  const [endReason,  setEndReason]  = useState<'completed' | 'timeout'>('completed');
  const [activePara, setActivePara] = useState(0);
  const [elapsed,    setElapsed]    = useState(0);
  const [averageDifficulty, setAverageDifficulty] = useState(0);
  const [cameraActive, setCameraActive] = useState(false);
  const [estimatedWords, setEstimatedWords] = useState(0);

  const maxDuration = getMaxDuration(profile.age);

  // ✅ Syllabes pour dyslexia ET unknown
  const isDyslexic =
    profile.neurodivergenceTypes.includes('dyslexia') ||
    profile.neurodivergenceTypes.includes('unknown');

  const { currentParams, isActive: adapterActive, resetAdaptations } = useTextAdapter(profile, sessionId);
  const { start: startTracking, hasPermission, noConsent } = useEyeTracking(
    profile.id, sessionId, profile);
  const { direction, isRTL, updateForText } = useBilingual(text.content);

  // Forcer l'initialisation des adaptations au démarrage
  const [adaptationsInitialized, setAdaptationsInitialized] = useState(false);

  const paragraphs = text.content.split(/\n\n+/).filter(p => p.trim().length > 0);
  const totalWords = text.content.split(/\s+/).length;

  // 🧪 Initialiser le debugger au montage
  useEffect(() => {
    console.log('%c🧪 EYE-TRACKING DEBUGGER ACTIF', 'color: #FF6B6B; font-weight: bold; font-size: 14px');
    console.log('%cCommandes disponibles dans la console:', 'color: #888; font-size: 12px');
    console.log(
      '%c  • window.__eyeTrackerDebug.status()  → État général du tracking\n' +
      '  • window.__eyeTrackerDebug.events()  → Tous les événements reçus\n' +
      '  • window.__eyeTrackerDebug.webgazer()→ État de WebGazer\n' +
      '  • window.__eyeTrackerDebug.clear()   → Réinitialiser les compteurs',
      'color: #6496C8; font-size: 11px; font-family: monospace'
    );
  }, []);

  // ── Écouter les événements de caméra ──────────────────────────────────
  useEffect(() => {
    const unsub = EventBus.on('camera:started', () => {
      setCameraActive(true);
    });
    return unsub;
  }, []);

  // ── Écouter les métriques pour le compteur scientifique ────────────────
  useEffect(() => {
    if (!started) return;

    const unsub = EventBus.on<GazeMetrics>('gaze:metrics', (event) => {
      metricsRef.current.push(event.payload);
      wordCounterRef.current?.addMetrics(event.payload);

      // Mettre à jour les mots estimés en temps réel
      const result = calculateReadingMetrics(metricsRef.current, Date.now() - startTimeRef.current);
      setEstimatedWords(result.estimatedWords);
    });

    return unsub;
  }, [started]);

  // ── Appliquer les adaptations recommandées au démarrage ──────────────────
  useEffect(() => {
    if (started && recommendedAdaptations) {
      EventBus.emit('adaptation:apply', recommendedAdaptations, sessionId);
    }
  }, [started, sessionId, recommendedAdaptations]);

  // ── Callbacks ─────────────────────────────────────────────────────────────
  // IMPORTANT: Défini AVANT les useEffect pour éviter "totalWords is not defined"
  const handleEnd = useCallback((reason: 'completed' | 'timeout') => {
    if (ended) return;
    setEnded(true);
    setEndReason(reason);

    // Calculer les mots estimés avec le compteur scientifique
    const finalMetrics = calculateReadingMetrics(metricsRef.current, elapsed);
    const wordsToReport = finalMetrics.estimatedWords > 0 ? finalMetrics.estimatedWords : totalWords;

    // Délai pour permettre à l'UI de se mettre à jour avant l'appel callback
    setTimeout(() => {
      onSessionEnd?.(wordsToReport, averageDifficulty);
    }, 100);
  }, [ended, onSessionEnd, totalWords, averageDifficulty, elapsed]);

  const handleStart = useCallback(async () => {
    setStarted(true);
    startTimeRef.current = Date.now();
    updateForText(text.content);

    // Initialiser le compteur scientifique de mots
    wordCounterRef.current = new ScientificWordCounter(totalWords);
    metricsRef.current = [];

    await startTracking();

    // ✅ Initialiser le simulateur pour les tests (CTRL+T)
    const simulator = new GazeSimulator({ sessionId });
    // Rendre le simulateur accessible globalement pour débogage
    if (!window.__gazeSimulator) {
      window.__gazeSimulator = {
        toggle: () => simulator.toggle(),
        isActive: () => simulator.getIsActive(),
      };
    }
  }, [startTracking, text.content, updateForText, totalWords, sessionId]);

  const goNext = useCallback(() => {
    if (activePara === paragraphs.length - 1) {
      handleEnd('completed');
    } else {
      setActivePara(p => p + 1);
    }
  }, [activePara, paragraphs.length, handleEnd]);

  const goPrev = useCallback(() => setActivePara(p => Math.max(p - 1, 0)), []);

  // Timer
  useEffect(() => {
    if (!started || ended) return;
    const interval = setInterval(() => {
      const el = Date.now() - startTimeRef.current;
      setElapsed(el);
      if (el >= maxDuration) handleEnd('timeout');
    }, 1000);
    return () => {
      clearInterval(interval);
    };
  }, [started, ended, maxDuration, handleEnd]);

  useEffect(() => {
    if (!started || ended) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowUp'   || e.key === 'ArrowLeft')  goPrev();
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, [started, ended, goNext, goPrev]);

  const readerStyle: React.CSSProperties = {
    fontFamily:      currentParams?.fontFamily || 'var(--qs-font-family, Arial, sans-serif)',
    fontSize:        currentParams?.fontSize || 'var(--qs-font-size, 1rem)',
    lineHeight:      currentParams?.lineHeight || 'var(--qs-line-height, 1.6)',
    letterSpacing:   currentParams?.letterSpacing || 'var(--qs-letter-spacing, normal)',
    wordSpacing:      currentParams?.wordSpacing || 'var(--qs-word-spacing, normal)',
    backgroundColor: currentParams?.backgroundColor || 'var(--qs-bg-color, #FFFFFF)',
    color:           currentParams?.textColor || 'var(--qs-text-color, #1A1A1A)',
    direction,
    textAlign:       isRTL ? 'right' : 'left',
    transition:      'all 500ms ease',
    borderRadius:    12,
    padding:         '1.5rem',
    minHeight: '200px',
  };

  if (!started) return (
    <StartScreen
      title={text.title}
      profile={profile}
      hasConsent={!noConsent && hasPermission !== false}
      onStart={handleStart}
    />
  );

  if (ended) return (
    <EndScreen
      profile={profile}
      wordsRead={totalWords}
      estimatedWords={estimatedWords}
      elapsed={elapsed}
      reason={endReason}
      isSaving={isSaving}
      onExit={onExit || (() => {})}
      onSessionEnd={() => {}}
    />
  );

  const timeLeft    = Math.max(0, maxDuration - elapsed);
  const timeWarning = timeLeft < 2 * 60 * 1000;

  return (
    <div style={{ position: 'relative' }}>
      {/* Notification de statut caméra (loading, success, error) */}
      <CameraNotification sessionId={sessionId} />

      {/* Curseur de regard */}
      <GazeCursor
        isActive={started && (hasPermission === true || hasPermission === null)}
        sessionId={sessionId}
        targetElement={containerRef}
      />

      {/* Badge MODE TEST (CTRL+T) */}
      <div style={{
        position: 'fixed',
        bottom: 20,
        right: 20,
        padding: '8px 12px',
        background: 'linear-gradient(135deg, #FF6B6B 0%, #FF8E72 100%)',
        color: '#fff',
        borderRadius: 8,
        fontSize: '0.7rem',
        fontWeight: 600,
        zIndex: 9998,
        boxShadow: '0 4px 12px rgba(255, 107, 107, 0.4)',
        cursor: 'help',
        title: 'CTRL+T = Mode test (simulateur de regard)',
      }}>
        🧪 CTRL+T = Test
      </div>

      {/* Indicateur d'adaptation visuelle appliquée */}
      {started && currentParams && (
        <div style={{
          padding: '0.6rem 1rem',
          background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
          borderRadius: 10,
          marginBottom: '1rem',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          color: '#fff',
          fontSize: '0.8rem',
          boxShadow: '0 2px 8px rgba(102, 126, 234, 0.3)',
        }}>
          <span style={{ fontSize: '1.2rem' }}>✨</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>
              Adaptation active pour {profile.name}
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: '0.72rem', opacity: 0.9 }}>
              <span>📝 Police: <strong>{currentParams.fontFamily || 'Dyslexie'}</strong></span>
              <span>↕️ Interligne: <strong>{currentParams.lineHeight || 1.8}x</strong></span>
              <span>↔️ Espacement: <strong>{currentParams.letterSpacing || '0.05em'}</strong></span>
              {currentParams.backgroundColor && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{
                    width: 14, height: 14, borderRadius: 3,
                    background: currentParams.backgroundColor,
                    border: '1px solid rgba(255,255,255,0.3)'
                  }} />
                  Couleur fond
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <AdaptationIndicator isActive={adapterActive && !!currentParams} />
      <ReadingProgress textLength={text.content.length} containerRef={containerRef} />

      {/* Timer */}
      <div style={{
        textAlign: 'right', fontSize: '0.78rem', marginBottom: '0.5rem',
        color: timeWarning ? '#A32D2D' : '#B4B2A9',
        fontWeight: timeWarning ? 500 : 400,
      }}>
        {timeWarning ? '⚠️ ' : ''}Temps restant : {formatTime(timeLeft)}
      </div>

      {/* Bannière caméra */}
      {hasPermission === false && !noConsent && (
        <div style={{
          padding: '0.5rem 1rem', background: '#FFF8E7',
          borderLeft: '3px solid #BA7517', marginBottom: '1rem',
          fontSize: '0.875rem', color: '#633806',
        }}>
          Mode adaptation manuelle — caméra non disponible
        </div>
      )}

      {/* Zone lecture */}
      <article
        ref={containerRef}
        className="qs-reader"
        style={readerStyle}
        lang={isRTL ? 'ar' : 'fr'}
        dir={direction}
        tabIndex={0}
      >
        <h1 style={{ marginBottom: '1.5em', fontSize: '1.4em', fontWeight: 600 }}>
          {text.title}
        </h1>

        {paragraphs.map((para, i) => (
          <div key={i} onClick={() => setActivePara(i)} style={{ cursor: 'pointer' }}>
            {i === activePara && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 6,
                marginBottom: 2, color: '#1D9E75',
                fontSize: '0.78rem', fontWeight: 500,
              }}>
                <span>▶ Tu lis ici</span>
                <span style={{ fontSize: '0.7rem', color: '#B4B2A9', fontWeight: 400 }}>
                  {i + 1} / {paragraphs.length}
                </span>
              </div>
            )}
            <ReadingParagraph
              text={para}
              isDyslexic={isDyslexic}
              isRTL={isRTL}
              isActive={i === activePara}
            />
          </div>
        ))}
      </article>

      {/* Navigation */}
      <div style={{
        display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', marginTop: '1.5rem', gap: 12,
      }}>
        <button
          onClick={goPrev}
          disabled={activePara === 0}
          style={{
            padding: '0.6rem 1.25rem', border: '1.5px solid #D3D1C7',
            borderRadius: 10, background: 'transparent',
            cursor: activePara === 0 ? 'not-allowed' : 'pointer',
            color: activePara === 0 ? '#B4B2A9' : '#085041',
            fontSize: '0.9rem', fontWeight: 500,
          }}
        >← Précédent</button>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {paragraphs.map((_, i) => (
            <div
              key={i}
              onClick={() => setActivePara(i)}
              style={{
                width: i === activePara ? 20 : 8, height: 8,
                borderRadius: 4, cursor: 'pointer',
                background: i === activePara ? '#1D9E75' : i < activePara ? '#9FE1CB' : '#D3D1C7',
                transition: 'all 0.2s',
              }}
            />
          ))}
        </div>

        <button
          onClick={goNext}
          style={{
            padding: '0.6rem 1.25rem', border: 'none', borderRadius: 10,
            background: activePara === paragraphs.length - 1 ? '#085041' : '#1D9E75',
            color: '#fff', cursor: 'pointer',
            fontSize: '0.9rem', fontWeight: 500,
          }}
        >
          {activePara === paragraphs.length - 1 ? 'Terminer ✓' : 'Suivant →'}
        </button>
      </div>

      <p style={{ textAlign: 'center', fontSize: '0.72rem', color: '#B4B2A9', marginTop: '0.75rem' }}>
        Touches ← → pour naviguer
      </p>
    </div>
  );
};