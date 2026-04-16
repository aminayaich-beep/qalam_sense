/**
 * useGazeCursor.ts
 * RÔLE : Hook React qui gère le curseur de regard.
 * Utilise le GazeFilter avancé pour filtrer les positions avec Kalman/Exponential smoothing.
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { EventBus } from '../../core/event-bus/EventBus';
import { GazeFilter, GazeFilterFactory } from '../../core/eye-tracking/GazeFilter';
import type { GazeMetrics } from '../../shared/types';

interface GazePosition {
  x: number;
  y: number;
  timestamp: number;
}

interface SignalQuality {
  level: 'good' | 'medium' | 'poor';
  confidence: number;
}

export function useGazeCursor(isTrackingActive: boolean, sessionId: string) {
  const [position, setPosition] = useState<GazePosition>({ x: -100, y: -100, timestamp: 0 });
  const [signalQuality, setSignalQuality] = useState<SignalQuality>({ level: 'poor', confidence: 0 });
  const [isVisible, setIsVisible] = useState(false);

  // Filtre avancé pour stabiliser les positions
  const gazeFilterRef = useRef<GazeFilter | null>(null);
  const filterInitializedRef = useRef(false);

  /**
   * Calcule la qualité du signal basée sur les métriques oculométriques
   */
  const calculateQuality = useCallback((metrics: GazeMetrics): SignalQuality => {
    let confidence = 0.5;

    // Facteur de fixation
    if (metrics.fixationDuration >= 150 && metrics.fixationDuration <= 400) {
      confidence += 0.2;
    } else if (metrics.fixationDuration >= 100 && metrics.fixationDuration <= 500) {
      confidence += 0.1;
    }

    // Facteur de saccade
    if (metrics.saccadeSpeed >= 30 && metrics.saccadeSpeed <= 700) {
      confidence += 0.15;
    }

    // Facteur de clignements
    if (metrics.blinkRate >= 12 && metrics.blinkRate <= 25) {
      confidence += 0.1;
    }

    // Facteur de régressions
    if (metrics.regressionCount <= 3) {
      confidence += 0.05;
    }

    confidence = Math.min(1, Math.max(0, confidence));

    let level: 'good' | 'medium' | 'poor';
    if (confidence >= 0.7) {
      level = 'good';
    } else if (confidence >= 0.4) {
      level = 'medium';
    } else {
      level = 'poor';
    }

    return { level, confidence };
  }, []);

  /**
   * Lisse la position avec le GazeFilter avancé (Kalman + Exponential smoothing)
   */
  const smoothPosition = useCallback((newPosition: GazePosition): GazePosition => {
    if (!gazeFilterRef.current) {
      gazeFilterRef.current = GazeFilterFactory.forReading();
    }

    // Initialiser le filtre à la première position
    if (!filterInitializedRef.current) {
      gazeFilterRef.current.initialize(newPosition);
      filterInitializedRef.current = true;
    }

    // ✅ Appliquer le filtrage avancé
    const filtered = gazeFilterRef.current.process(newPosition);

    return {
      x: filtered.x,
      y: filtered.y,
      timestamp: filtered.timestamp,
    };
  }, []);

  /**
   * Gestionnaire d'événement pour les métriques de regard
   */
  const handleMetrics = useCallback((metrics: GazeMetrics) => {
    const quality = calculateQuality(metrics);
    setSignalQuality(quality);
    setIsVisible(true);
  }, [calculateQuality]);

  /**
   * Gestionnaire d'événement pour les positions de regard
   */
  const handlePosition = useCallback((x: number, y: number, timestamp: number = Date.now()) => {
    const newPosition = { x, y, timestamp };
    const smoothedPosition = smoothPosition(newPosition);
    setPosition(smoothedPosition);
  }, [smoothPosition]);

  useEffect(() => {
    if (!isTrackingActive) {
      setIsVisible(false);
      setPosition({ x: -100, y: -100, timestamp: 0 });
      // Reset le filtre
      if (gazeFilterRef.current) {
        gazeFilterRef.current.reset();
      }
      filterInitializedRef.current = false;
      return;
    }

    // Abonnement aux métriques anonymisées
    const unsubMetrics = EventBus.on<GazeMetrics>('gaze:metrics', (event) => {
      handleMetrics(event.payload);
    });

    // Abonnement aux positions brutes (émises par EyeTracker après anonymisation partielle)
    const unsubPosition = EventBus.on<{ x: number; y: number; timestamp: number }>('gaze:position', (event) => {
      handlePosition(event.payload.x, event.payload.y, event.payload.timestamp);
    });

    return () => {
      unsubMetrics();
      unsubPosition();
      // NE PAS reset le filtre ici - il faut garder les données pour la session
    };
  }, [isTrackingActive, handleMetrics, handlePosition]);

  /**
   * Affiche/masque le curseur
   */
  const show = useCallback(() => setIsVisible(true), []);
  const hide = useCallback(() => setIsVisible(false), []);

  return {
    position,
    signalQuality,
    isVisible,
    show,
    hide,
  };
}

export default useGazeCursor;
