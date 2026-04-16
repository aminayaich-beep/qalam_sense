/**
 * GazeSimulator.ts
 * RÔLE : Simule un regard stable pour tester le système sans caméra
 * 
 * TOUCHES CLAVIER :
 * - CTRL+T : Active/désactive le mode test
 * - Souris : Le curseur suit la souris (simule le regard)
 * 
 * Utile pour :
 * - Tester avec un seul œil (mouvements stables)
 * - Développer sans caméra
 * - Démonstration
 */

import { EventBus } from '../event-bus/EventBus';
import { logger } from '../../shared/logger';

interface GazeSimulatorConfig {
  simulationNoiseLevel?: number; // 0-1 : 0 = parfait | 1 = très bruyant
  emitRate?: number; // ms entre les événements
  sessionId: string;
}

export class GazeSimulator {
  private isActive = false;
  private noiseLevel = 0.15; // Petit peu de bruit réaliste
  private emitRate = 33; // ~30fps
  private sessionId = '';
  private lastMouseX = window.innerWidth / 2;
  private lastMouseY = window.innerHeight / 2;
  private emitInterval: ReturnType<typeof setInterval> | null = null;

  constructor(config: GazeSimulatorConfig) {
    this.sessionId = config.sessionId;
    this.noiseLevel = config.simulationNoiseLevel ?? 0.15;
    this.emitRate = config.emitRate ?? 33;

    // Enregistrer la souris
    this.setupMouseTracking();
    // Écouter CTRL+T
    this.setupKeyboardToggle();
  }

  private setupMouseTracking(): void {
    document.addEventListener('mousemove', (e) => {
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });
  }

  private setupKeyboardToggle(): void {
    document.addEventListener('keydown', (e) => {
      // CTRL+T pour activer/désactiver le mode test
      if (e.ctrlKey && e.key === 't') {
        e.preventDefault();
        this.toggle();
      }
    });
  }

  /**
   * Active/désactive le simulateur
   */
  toggle(): void {
    if (this.isActive) {
      this.stop();
    } else {
      this.start();
    }
  }

  /**
   * Démarre la simulation
   */
  start(): void {
    if (this.isActive) return;

    this.isActive = true;
    logger.info('GazeSimulator', '🧪 MODE TEST ACTIVÉ — La souris simule le regard');
    logger.info('GazeSimulator', 'Bougez la souris pour tester | CTRL+T pour désactiver');

    // Émettre les positions de regard simulées
    this.emitInterval = setInterval(() => {
      this.emitSimulatedGaze();
    }, this.emitRate);

    // Émit un événement pour notifier que le simulateur est actif
    EventBus.emit('gaze:simulator-active', {
      isActive: true,
      sessionId: this.sessionId,
      timestamp: Date.now(),
    }, this.sessionId);
  }

  /**
   * Arrête la simulation
   */
  stop(): void {
    if (!this.isActive) return;

    this.isActive = false;
    if (this.emitInterval) {
      clearInterval(this.emitInterval);
      this.emitInterval = null;
    }

    logger.info('GazeSimulator', '🧪 MODE TEST DÉSACTIVÉ');

    EventBus.emit('gaze:simulator-active', {
      isActive: false,
      sessionId: this.sessionId,
      timestamp: Date.now(),
    }, this.sessionId);
  }

  /**
   * Génère une position de regard avec petit bruit réaliste
   */
  private emitSimulatedGaze(): void {
    // Position de la souris + bruit aléatoire (simule imprécision)
    const noise = this.noiseLevel;
    const noisyX = this.lastMouseX + (Math.random() - 0.5) * 2 * noise * 50;
    const noisyY = this.lastMouseY + (Math.random() - 0.5) * 2 * noise * 50;

    // Clamp aux limites
    const x = Math.max(0, Math.min(window.innerWidth, noisyX));
    const y = Math.max(0, Math.min(window.innerHeight, noisyY));

    // Émettre comme événement gaze:position réel
    EventBus.emit('gaze:position', {
      x,
      y,
      confidence: 0.8 + Math.random() * 0.2, // 0.8-1.0
      timestamp: Date.now(),
    }, this.sessionId);

    // Émettre aussi des métriques
    EventBus.emit('gaze:metrics', {
      x,
      y,
      fixationDuration: 0,
      saccadeDistance: 0,
      pupilDilationChange: 0,
      confidence: 0.85,
      sessionId: this.sessionId,
      timestamp: Date.now(),
    }, this.sessionId);
  }

  /**
   * Retourne si le simulateur est actif
   */
  getIsActive(): boolean {
    return this.isActive;
  }
}

// Export pour utilisation globale
declare global {
  interface Window {
    __gazeSimulator?: { toggle: () => void; isActive: () => boolean };
  }
}

/**
 * Fonction globale pour activer le mode test depuis la console
 */
export function enableGazeSimulator(sessionId: string): void {
  const simulator = new GazeSimulator({ sessionId });
  window.__gazeSimulator = {
    toggle: () => simulator.toggle(),
    isActive: () => simulator.getIsActive(),
  };
  simulator.start();
  logger.info(
    'GazeSimulator',
    '✅ Simulateur disponible globalement'
  );
  logger.info('GazeSimulator', 'Utilisez window.__gazeSimulator.toggle() pour activer/désactiver');
}
