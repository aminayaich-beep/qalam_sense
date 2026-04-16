/**
 * GazeCursor.tsx
 * RÔLE : Affiche un curseur visuel qui suit le regard de l'enfant sur l'écran.
 * Basé sur les coordonnées de regard anonymisées envoyées par l'EyeTracker.
 *
 * FONCTIONNALITÉS :
 * - Animation fluide avec interpolation des positions
 * - Indicateur de qualité du signal (fiabilité de la détection)
 * - Cache/affichage automatique selon l'état de l'eye-tracking
 * - Design amélioré pour une meilleure visibilité
 */

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { EventBus } from '../../core/event-bus/EventBus';
import { GazeFilter, GazeFilterFactory } from '../../core/eye-tracking/GazeFilter';
import type { GazeMetrics } from '../../shared/types';

interface GazeCursorProps {
  isActive: boolean;
  sessionId: string;
  targetElement?: React.RefObject<HTMLElement | null>;
  filterMode?: 'reading' | 'fixation' | 'standard'; // Mode du filtre
}

// Types pour les événements de regard
interface GazePositionEvent {
  x: number;
  y: number;
  confidence: number;
  timestamp: number;
}

export const GazeCursor: React.FC<GazeCursorProps> = ({
  isActive,
  sessionId,
  targetElement,
  filterMode = 'reading',
}) => {
  const cursorRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef({ x: 0, y: 0 });
  const targetRef = useRef({ x: 0, y: 0 });
  const animationRef = useRef<number | null>(null);
  const lastPositionTime = useRef<number>(0);
  const gazeFilterRef = useRef<GazeFilter | null>(null);
  const filterInitializedRef = useRef(false);

  const [position, setPosition] = useState({ x: -100, y: -100 });
  const [signalQuality, setSignalQuality] = useState<'good' | 'medium' | 'poor'>('poor');
  const [isVisible, setIsVisible] = useState(false);
  const [hasData, setHasData] = useState(false);

  // Initialiser le filtre de regard
  useEffect(() => {
    if (!isActive) {
      if (gazeFilterRef.current) {
        gazeFilterRef.current.reset();
        gazeFilterRef.current = null;
      }
      filterInitializedRef.current = false;
      return;
    }

    // Créer le filtre selon le mode
    if (filterMode === 'reading') {
      gazeFilterRef.current = GazeFilterFactory.forReading();
    } else if (filterMode === 'fixation') {
      gazeFilterRef.current = GazeFilterFactory.forFixation();
    } else {
      gazeFilterRef.current = GazeFilterFactory.standard();
    }

    return () => {
      filterInitializedRef.current = false;
    };
  }, [isActive, filterMode]);

  /**
   * Calcule la qualité du signal basée sur les métriques oculométriques
   */
  const calculateSignalQuality = useCallback((metrics: GazeMetrics): 'good' | 'medium' | 'poor' => {
    // Bonne qualité : fixation stable et saccades normales
    if (metrics.fixationDuration >= 150 && metrics.fixationDuration <= 500) {
      if (metrics.saccadeSpeed >= 30 && metrics.saccadeSpeed <= 800) {
        return 'good';
      }
    }

    // Qualité moyenne : légèrement hors des normes
    if (metrics.fixationDuration >= 100 && metrics.fixationDuration <= 600) {
      return 'medium';
    }

    return 'poor';
  }, []);

  /**
   * Animation frame : utilise la position filtrée directement
   * Le filtrage Kalman/Exponential de GazeFilter gère la stabilité
   */
  useEffect(() => {
    if (!isActive || !gazeFilterRef.current) {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      return;
    }

    const animate = () => {
      // Utiliser la position cible filtrée directement
      setPosition({ x: targetRef.current.x, y: targetRef.current.y });
      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
    };
  }, [isActive]);

  /**
   * Abonnement aux événements de regard anonymisé
   */
  useEffect(() => {
    if (!isActive) {
      setIsVisible(false);
      setHasData(false);
      return;
    }

    let positionCount = 0;
    let metricsCount = 0;

    // Initialiser la position au centre de l'écran
    targetRef.current = { x: window.innerWidth / 2, y: window.innerHeight / 2 };

    // Écouter les métriques anonymisées
    const unsubMetrics = EventBus.on<GazeMetrics>('gaze:metrics', (event) => {
      metricsCount++;
      const metrics = event.payload;

      // DEBUG : log tous les 30 événements
      if (metricsCount % 30 === 0) {
        console.log('📊 GazeCursor reçoit gaze:metrics', { count: metricsCount, metrics });
      }

      // Calculer la qualité du signal
      const quality = calculateSignalQuality(metrics);
      setSignalQuality(quality);
      setIsVisible(true);
      setHasData(true);

      // Masquer le curseur après 3 secondes sans nouvelles données
      lastPositionTime.current = Date.now();
    });

    // Écouter les positions brutes (pour le curseur)
    const unsubPosition = EventBus.on<GazePositionEvent>('gaze:position', (event) => {
      positionCount++;
      const { x, y, confidence, timestamp } = event.payload;

      // DEBUG : log tous les 30 événements
      if (positionCount % 30 === 0) {
        console.log('👁️ GazeCursor reçoit gaze:position', { count: positionCount, x, y, confidence });
      }

      // Ignorer les positions avec confiance très faible
      if (confidence < 0.3) return;

      // Initialiser le filtre à la première position
      if (!filterInitializedRef.current && gazeFilterRef.current) {
        gazeFilterRef.current.initialize({ x, y, timestamp });
        filterInitializedRef.current = true;
      }

      // ✅ APPLIQUER LE FILTRE AVANCÉ (ou décommenter pour désactiver)
      if (gazeFilterRef.current) {
        const filtered = gazeFilterRef.current.process({ x, y, timestamp });
        
        // 💡 OPTION : Utiliser la position RAW si vous trouvez le filtre trop lent
        // Décommenter la ligne ci-dessous pour tester sans lissage :
        // const filtered = { x, y };

        // Ajuster les coordonnées selon l'élément cible (si spécifié)
        let adjustedX = filtered.x;
        let adjustedY = filtered.y;

        if (targetElement?.current) {
          const rect = targetElement.current.getBoundingClientRect();
          adjustedX = filtered.x;
          adjustedY = filtered.y;
        }

        // Limiter aux dimensions de l'écran
        adjustedX = Math.max(0, Math.min(window.innerWidth, adjustedX));
        adjustedY = Math.max(0, Math.min(window.innerHeight, adjustedY));

        targetRef.current = { x: adjustedX, y: adjustedY };
        lastPositionTime.current = Date.now();
      }
    });

    // Timeout pour masquer le curseur si pas de données récentes
    const timeoutCheck = setInterval(() => {
      if (Date.now() - lastPositionTime.current > 500) {  // ← Réduit de 1000 pour plus de réactivité
        setIsVisible(false);
      }
    }, 250);  // ← Check plus souvent (250ms au lieu de 500ms)

    return () => {
      unsubMetrics();
      unsubPosition();
      clearInterval(timeoutCheck);
    };
  }, [isActive, targetElement, calculateSignalQuality]);

  // Styles basés sur la qualité du signal + mode en attente
  const getCursorStyles = (): React.CSSProperties => {
    const baseStyles: React.CSSProperties = {
      position: 'fixed',
      left: position.x,
      top: position.y,
      width: 32,
      height: 32,
      borderRadius: '50%',
      pointerEvents: 'none',
      transform: 'translate(-50%, -50%)',
      zIndex: 9999,
      transition: 'opacity 0.3s ease, transform 0.1s ease',
      opacity: isVisible ? 1 : 0.2, // ← Toujours visible, même sans données
    };

    // Mode "en attente" (pas de données)
    if (!hasData) {
      return {
        ...baseStyles,
        background: 'radial-gradient(circle, rgba(100, 150, 200, 0.8) 0%, rgba(100, 150, 200, 0.3) 70%, transparent 100%)',
        boxShadow: '0 0 20px rgba(100, 150, 200, 0.5), inset 0 0 8px rgba(255,255,255, 0.2)',
        border: '2px solid #6496C8',
        opacity: 0.8,
      };
    }

    switch (signalQuality) {
      case 'good':
        return {
          ...baseStyles,
          background: 'radial-gradient(circle, rgba(29, 158, 117, 0.9) 0%, rgba(29, 158, 117, 0.4) 60%, transparent 100%)',
          boxShadow: '0 0 30px rgba(29, 158, 117, 0.8), 0 0 60px rgba(29, 158, 117, 0.4)',
          border: '3px solid #1D9E75',
        };
      case 'medium':
        return {
          ...baseStyles,
          background: 'radial-gradient(circle, rgba(245, 158, 11, 0.9) 0%, rgba(245, 158, 11, 0.4) 60%, transparent 100%)',
          boxShadow: '0 0 25px rgba(245, 158, 11, 0.7), 0 0 50px rgba(245, 158, 11, 0.3)',
          border: '3px solid #F59E0B',
        };
      case 'poor':
        return {
          ...baseStyles,
          background: 'radial-gradient(circle, rgba(239, 68, 68, 0.7) 0%, rgba(239, 68, 68, 0.2) 60%, transparent 100%)',
          boxShadow: '0 0 20px rgba(239, 68, 68, 0.5)',
          border: '3px solid #EF4444',
        };
    }
  };

  // Ne pas rendre le curseur si inactif
  if (!isActive) return null;

  return (
    <>
      {/* Curseur principal - PLUS GRAND ET PLUS VISIBLE */}
      <div ref={cursorRef} style={getCursorStyles()}>
        {/* Point central */}
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 10,
          height: 10,
          borderRadius: '50%',
          background: '#fff',
          boxShadow: '0 0 10px rgba(0,0,0,0.3)',
        }} />
        {/* Croix pour mieux voir le centre */}
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 20,
          height: 2,
          background: 'rgba(255,255,255,0.5)',
        }} />
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: 2,
          height: 20,
          background: 'rgba(255,255,255,0.5)',
        }} />
        
        {/* Indicateur "En attente" */}
        {!hasData && (
          <div style={{
            position: 'absolute',
            top: '-20px',
            left: '50%',
            transform: 'translateX(-50%)',
            fontSize: '10px',
            fontWeight: 'bold',
            color: '#6496C8',
            whiteSpace: 'nowrap',
            animation: 'pulse 1.5s infinite',
          }}>
            ⏳
          </div>
        )}
      </div>

      {/* Indicateur de qualité - PLUS VISIBLE */}
      <div style={{
        position: 'fixed',
        bottom: 24,
        right: 24,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 16px',
        background: 'rgba(0,0,0,0.75)',
        borderRadius: 24,
        fontSize: '0.8rem',
        color: '#fff',
        opacity: isVisible && hasData ? 1 : 0.5,
        transition: 'opacity 0.3s ease',
        pointerEvents: 'none',
        backdropFilter: 'blur(4px)',
        boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
      }}>
        <span style={{
          width: 12,
          height: 12,
          borderRadius: '50%',
          background: signalQuality === 'good' ? '#1D9E75' : signalQuality === 'medium' ? '#F59E0B' : '#EF4444',
          boxShadow: `0 0 10px ${signalQuality === 'good' ? '#1D9E75' : signalQuality === 'medium' ? '#F59E0B' : '#EF4444'}`,
        }} />
        <span style={{ fontWeight: 500 }}>
          {signalQuality === 'good' ? '✓ Suivi actif' : signalQuality === 'medium' ? '~ Suivi moyen' : '✗ Recherche...'}
        </span>
      </div>
    </>
  );
};

export default GazeCursor;
