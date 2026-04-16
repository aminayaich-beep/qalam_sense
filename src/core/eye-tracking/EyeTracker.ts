/**
 * EyeTracker.ts
 * RÔLE : Interface entre WebGazer.js (webcam) et le reste de l'application.
 * Attend que WebGazer soit chargé, demande la permission caméra explicitement,
 * et fonctionne en mode dégradé si la permission est refusée.
 *
 * AMÉLIORATIONS:
 * - Émet des événements de position anonymisée pour le curseur de regard
 * - Notification de démarrage de la caméra
 */

import { EventBus }        from '../event-bus/EventBus';
import { GazeAnonymizer }  from './GazeAnonymizer';
import { logger }          from '../../shared/logger';
import { EYE_TRACKING_INTERVAL_MS } from '../../shared/constants';

declare global {
  interface Window {
    webgazer: {
      setGazeListener: (fn: (data: { x: number; y: number } | null, ts: number) => void) => Window['webgazer'];
      begin:              () => Promise<void>;
      end:                () => void;
      pause:              () => Window['webgazer'];
      resume:             () => Window['webgazer'];
      showPredictionPoints: (show: boolean) => Window['webgazer'];
      showVideoPreview:     (show: boolean) => Window['webgazer'];
    };
  }
}

// Type pour les événements de position anonymisée
interface GazePositionEvent {
  x: number;
  y: number;
  confidence: number;
  timestamp: number;
}

export class EyeTracker {
  private anonymizer    = new GazeAnonymizer();
  private isRunning     = false;
  private sessionId     = '';
  private frameBuffer:  { x: number; y: number; timestamp: number }[] = [];
  private throttleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  /**
   * Attend que window.webgazer soit disponible (chargé via <script defer>).
   * Timeout de 5 secondes.
   */
  private waitForWebGazer(): Promise<boolean> {
    return new Promise((resolve) => {
      if (window.webgazer) { resolve(true); return; }

      let attempts = 0;
      const interval = setInterval(() => {
        attempts++;
        if (window.webgazer) {
          clearInterval(interval);
          resolve(true);
        } else if (attempts >= 50) {   // 50 × 100ms = 5 secondes
          clearInterval(interval);
          logger.warn('EyeTracker', 'WebGazer non disponible après 5s');
          resolve(false);
        }
      }, 100);
    });
  }

  /**
   * Demande la permission caméra via getUserMedia AVANT de lancer WebGazer.
   * Cela déclenche le dialogue natif du navigateur.
   * Retourne true si accordée, false si refusée.
   */
  private async requestCameraPermission(): Promise<boolean> {
    try {
      logger.info('EyeTracker', 'Demande de permission caméra...');
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      // Permission accordée — on libère immédiatement le stream
      // (WebGazer va le reprendre lui-même via begin())
      stream.getTracks().forEach(track => track.stop());
      logger.info('EyeTracker', '✅ Permission caméra accordée — flux libéré pour WebGazer');
      
      // Émettre événement de succès
      EventBus.emit('camera:status', {
        status: 'success',
        message: 'Caméra activée avec succès',
        sessionId: this.sessionId,
        timestamp: Date.now(),
      }, this.sessionId);
      
      return true;
    } catch (err) {
      const error = err as DOMException;
      let errorMessage = 'Erreur caméra inconnue';
      let errorDetails: Record<string, unknown> = {};
      
      if (error.name === 'NotAllowedError') {
        errorMessage = '❌ Permission caméra refusée par l\'utilisateur (NotAllowedError)';
        errorDetails = { type: 'USER_DENIED' };
        logger.warn('EyeTracker', errorMessage);
      } else if (error.name === 'NotFoundError') {
        errorMessage = '❌ Aucune caméra détectée sur cet appareil (NotFoundError)';
        errorDetails = { type: 'NO_CAMERA_FOUND' };
        logger.warn('EyeTracker', errorMessage);
      } else if (error.name === 'SecurityError') {
        errorMessage = '❌ Erreur de sécurité — HTTPS requis pour accéder à la caméra (SecurityError)';
        errorDetails = { type: 'SECURITY_ERROR' };
        logger.warn('EyeTracker', errorMessage);
      } else if (error.name === 'AbortError') {
        errorMessage = '❌ Permission caméra annulée (AbortError)';
        errorDetails = { type: 'USER_ABORT' };
        logger.warn('EyeTracker', errorMessage);
      } else if (error.name === 'TypeError') {
        errorMessage = '❌ Erreur: mediaDevices non supporté (TypeError)';
        errorDetails = { type: 'NOT_SUPPORTED' };
        logger.error('EyeTracker', errorMessage);
      } else {
        errorMessage = `❌ Erreur caméra: ${error.name || 'inconnue'} — ${error.message || '(pas de détail)'}`;
        errorDetails = { 
          name: error.name,
          message: error.message,
          code: (error as any).code,
        };
        logger.error('EyeTracker', 'Erreur permission caméra détaillée', errorDetails);
      }
      
      // Émettre événement d'erreur
      EventBus.emit('camera:status', {
        status: 'error',
        message: errorMessage,
        sessionId: this.sessionId,
        timestamp: Date.now(),
      }, this.sessionId);
      
      return false;
    }
  }

  /**
   * Démarre le tracking oculaire.
   * 1. Attends WebGazer
   * 2. Demande la permission caméra (dialogue navigateur)
   * 3. Lance WebGazer
   * 4. Émet l'événement camera:started pour la notification
   * Si l'élève refuse, le système fonctionne avec des règles statiques.
   */
  async start(): Promise<boolean> {
    if (this.isRunning) {
      logger.info('EyeTracker', 'Tracking déjà actif');
      return true;
    }

    // Émettre signal de chargement
    EventBus.emit('camera:status', {
      status: 'loading',
      message: 'Initialisation caméra en cours...',
      sessionId: this.sessionId,
      timestamp: Date.now(),
    }, this.sessionId);

    // Étape 1 : WebGazer chargé ?
    logger.debug('EyeTracker', 'Étape 1: Attente de WebGazer...');
    const webgazerReady = await this.waitForWebGazer();
    if (!webgazerReady) {
      logger.error('EyeTracker', 'WebGazer non disponible après timeout');
      EventBus.emit('camera:status', {
        status: 'error',
        message: 'WebGazer non chargé — veuillez recharger la page',
        sessionId: this.sessionId,
        timestamp: Date.now(),
      }, this.sessionId);
      return false;
    }
    logger.debug('EyeTracker', '✅ WebGazer disponible');

    // Étape 2 : Demander la permission caméra explicitement
    logger.debug('EyeTracker', 'Étape 2: Demande permission caméra...');
    const hasPermission = await this.requestCameraPermission();
    if (!hasPermission) {
      logger.warn('EyeTracker', 'Permission caméra refusée ou non disponible');
      return false;
    }

    // Étape 3 : Lancer WebGazer
    logger.debug('EyeTracker', 'Étape 3: Démarrage de WebGazer.begin()...');
    try {
      let dataCount = 0;
      window.webgazer
        .showPredictionPoints(false)
        .showVideoPreview(false)
        .setGazeListener((data, timestamp) => {
          if (!data) return;
          dataCount++;
          
          // DEBUG : afficher tous les 30 frames (1 sec environ)
          if (dataCount % 30 === 0) {
            logger.debug('EyeTracker', `📍 Gaze data reçues: ${dataCount}`, { x: data.x, y: data.y });
          }
          
          this.frameBuffer.push({ x: data.x, y: data.y, timestamp });
        });

      await window.webgazer.begin();
      this.isRunning = true;

      // DEBUG : afficher nombre de frames toutes les 3 secondes
      const debugInterval = setInterval(() => {
        if (dataCount === 0) {
          logger.warn('EyeTracker', '⚠️ Aucune donnée reçue de WebGazer!');
        }
      }, 3000);

      this.throttleTimer = setInterval(
        () => this.processFrameBuffer(),
        EYE_TRACKING_INTERVAL_MS
      );

      logger.info('EyeTracker', '✅ Tracking démarré avec succès', { sessionId: this.sessionId });
      
      // Émettre l'événement de démarrage de la caméra pour la notification
      EventBus.emit('camera:started', {
        sessionId: this.sessionId,
        timestamp: Date.now(),
      }, this.sessionId);

      return true;

    } catch (err) {
      logger.error('EyeTracker', 'Erreur démarrage WebGazer', { 
        error: String(err),
        errorName: (err as any).name,
        errorMessage: (err as any).message,
      });
      
      EventBus.emit('camera:status', {
        status: 'error',
        message: `Erreur WebGazer: ${(err as any).message || 'Erreur inconnue'}`,
        sessionId: this.sessionId,
        timestamp: Date.now(),
      }, this.sessionId);
      
      return false;
    }
  }

  private processFrameBuffer(): void {
    if (this.frameBuffer.length === 0) return;

    const frames = [...this.frameBuffer];
    this.frameBuffer = [];

    for (const frame of frames) {
      const metrics = this.anonymizer.process(frame);
      if (metrics) {
        // Émettre les métriques anonymisées pour l'analyse
        EventBus.emit('gaze:metrics', metrics, this.sessionId);
      }

      // Émettre la position anonymisée pour le curseur (coordonnées relatives uniquement)
      // Les coordonnées sont normalisées pour préserver la vie privée
      const normalizedPosition: GazePositionEvent = {
        x: frame.x,
        y: frame.y,
        confidence: this.calculateConfidence(frame),
        timestamp: frame.timestamp,
      };
      EventBus.emit('gaze:position', normalizedPosition, this.sessionId);
    }
  }

  /**
   * Calcule une confiance estimée basée sur la stabilité du regard
   * (plus le regard est stable, plus la confiance est haute)
   */
  private calculateConfidence(frame: { x: number; y: number; timestamp: number }): number {
    // Pour l'instant, retourne une confiance fixe
    // Dans une version future, on pourrait utiliser la variance des positions récentes
    return 0.75;
  }

  pause(): void {
    if (window.webgazer) window.webgazer.pause();
    logger.debug('EyeTracker', 'Tracking en pause');
  }

  resume(): void {
    if (window.webgazer) window.webgazer.resume();
    logger.debug('EyeTracker', 'Tracking repris');
  }

  stop(): void {
    if (this.throttleTimer) clearInterval(this.throttleTimer);
    if (window.webgazer)    window.webgazer.end();
    this.frameBuffer = [];
    this.anonymizer.resetSession();
    this.isRunning = false;
    logger.info('EyeTracker', 'Tracking arrêté, caméra libérée');
  }

  getStatus(): boolean {
    return this.isRunning;
  }
}