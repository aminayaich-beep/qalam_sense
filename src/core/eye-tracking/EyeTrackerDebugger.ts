/**
 * EyeTrackerDebugger.ts
 * RÔLE: Diagnostic en temps réel du système eye-tracking
 * Expose les infos via window.__eyeTrackerDebug pour console
 * 
 * UTILISATION :
 * - Dans la console du navigateur (F12) :
 *   window.__eyeTrackerDebug.status()     // État général
 *   window.__eyeTrackerDebug.events()     // Événements reçus
 *   window.__eyeTrackerDebug.webgazer()   // État de WebGazer
 *   window.__eyeTrackerDebug.clear()      // Réinitialiser les compteurs
 */

import { logger } from '../../shared/logger';

interface DebugStats {
  gazePositionEvents: number;
  gazeMetricsEvents: number;
  webgazerDataPoints: number;
  cameraStatusEvents: number;
  cameraStartedEvents: number;
  lastGazePositionTime: number | null;
  lastGazeMetricsTime: number | null;
  firstGazePositionTime: number | null;
  hasWebGazer: boolean;
  gazeSimulatorActive: boolean;
}

class EyeTrackerDebugger {
  private stats: DebugStats = {
    gazePositionEvents: 0,
    gazeMetricsEvents: 0,
    webgazerDataPoints: 0,
    cameraStatusEvents: 0,
    cameraStartedEvents: 0,
    lastGazePositionTime: null,
    lastGazeMetricsTime: null,
    firstGazePositionTime: null,
    hasWebGazer: false,
    gazeSimulatorActive: false,
  };

  private eventCounts = new Map<string, number>();

  constructor() {
    this.init();
  }

  private init(): void {
    // Écouter tous les événements via EventBus
    // Sera hookée dans EventBus.emit()

    // Exposer l'interface de debug
    if (typeof window !== 'undefined') {
      (window as any).__eyeTrackerDebug = {
        status: () => this.printStatus(),
        events: () => this.printEventCounts(),
        webgazer: () => this.printWebGazerStatus(),
        clear: () => this.clearStats(),
        stats: () => ({ ...this.stats }),
      };
    }

    logger.info('EyeTrackerDebugger', '🧪 Debugger initialisé. Utilisez window.__eyeTrackerDebug.status() dans la console');
  }

  recordGazePositionEvent(): void {
    this.stats.gazePositionEvents++;
    this.stats.lastGazePositionTime = Date.now();
    if (!this.stats.firstGazePositionTime) {
      this.stats.firstGazePositionTime = Date.now();
    }
  }

  recordGazeMetricsEvent(): void {
    this.stats.gazeMetricsEvents++;
    this.stats.lastGazeMetricsTime = Date.now();
  }

  recordWebGazerDataPoint(): void {
    this.stats.webgazerDataPoints++;
  }

  recordCameraStatusEvent(): void {
    this.stats.cameraStatusEvents++;
  }

  recordCameraStartedEvent(): void {
    this.stats.cameraStartedEvents++;
  }

  recordEvent(eventType: string): void {
    this.eventCounts.set(eventType, (this.eventCounts.get(eventType) || 0) + 1);
  }

  setGazeSimulatorActive(active: boolean): void {
    this.stats.gazeSimulatorActive = active;
  }

  private printStatus(): void {
    const uptime = this.stats.firstGazePositionTime ? Date.now() - this.stats.firstGazePositionTime : 0;
    const positionRate = uptime > 0 ? ((this.stats.gazePositionEvents / (uptime / 1000)).toFixed(1)) : '0';

    const message = `
╔════════════════════════════════════════════╗
║       EYE-TRACKING DEBUG STATUS             ║
╚════════════════════════════════════════════╝

📊 ÉVÉNEMENTS REÇUS:
  • gaze:position       : ${this.stats.gazePositionEvents} events (${positionRate} Hz)
  • gaze:metrics        : ${this.stats.gazeMetricsEvents} events
  • camera:status       : ${this.stats.cameraStatusEvents} events
  • camera:started      : ${this.stats.cameraStartedEvents} events
  • WebGazer data pts   : ${this.stats.webgazerDataPoints} points

⏱️ TIMING:
  • Premier événement   : ${this.stats.firstGazePositionTime ? new Date(this.stats.firstGazePositionTime).toLocaleTimeString() : 'N/A'}
  • Dernier événement   : ${this.stats.lastGazePositionTime ? new Date(this.stats.lastGazePositionTime).toLocaleTimeString() : 'N/A'}
  • Uptime              : ${(uptime / 1000).toFixed(1)}s

🎯 ÉTAT:
  • WebGazer chargé     : ${this.stats.hasWebGazer ? '✅ OUI' : '❌ NON'}
  • Simulateur actif    : ${this.stats.gazeSimulatorActive ? '✅ OUI (CTRL+T)' : '❌ NON'}

💡 DIAGNOSTIC:
${this.getDiagnosis()}

⚠️ SOLUTIONS SI AUCUN ÉVÉNEMENT:
  1. Vérifiez que les permissions caméra sont accordées
  2. Testez avec CTRL+T pour activer le simulateur (sans caméra)
  3. Vérifiez F12 console pour les erreurs WebGazer
  4. Rechargez la page (F5) et relancez
    `;

    console.log(message);
  }

  private getDiagnosis(): string {
    if (this.stats.gazePositionEvents === 0) {
      return '  ❌ PROBLÈME: Aucun événement gaze:position reçu\n     → WebGazer ne retourne pas de données\n     → Vérifiez les permissions caméra (F12 console)';
    }

    if (this.stats.gazePositionEvents < 10 && this.stats.gazePositionEvents > 0) {
      return '  ⚠️  FAIBLE: Très peu d\'événements reçus\n     → Vérifiez la qualité du calibrage WebGazer';
    }

    if (this.stats.gazePositionEvents > 100) {
      return '  ✅ NORMAL: Événements reçus correctement\n     → Le système fonctionne';
    }

    return '  ℹ️  En cours d\'observation...';
  }

  private printEventCounts(): void {
    const sorted = Array.from(this.eventCounts.entries())
      .sort((a, b) => b[1] - a[1]);

    let message = '\n🎯 TOUS LES ÉVÉNEMENTS:\n';
    for (const [eventType, count] of sorted) {
      message += `  • ${eventType.padEnd(30)} : ${count}\n`;
    }

    console.log(message);
  }

  private printWebGazerStatus(): void {
    const hasWebGazer = typeof (window as any).webgazer !== 'undefined';
    const message = `
✅ WebGazer chargé : ${hasWebGazer}
${hasWebGazer ? 
  `  • setGazeListener: ${typeof (window as any).webgazer.setGazeListener}
  • begin: ${typeof (window as any).webgazer.begin}
  • pause: ${typeof (window as any).webgazer.pause}
  • resume: ${typeof (window as any).webgazer.resume}
` : 
  'WebGazer n\'est pas chargé. Vérifiez index.html script src'}
    `;

    console.log(message);
  }

  private clearStats(): void {
    this.stats = {
      gazePositionEvents: 0,
      gazeMetricsEvents: 0,
      webgazerDataPoints: 0,
      cameraStatusEvents: 0,
      cameraStartedEvents: 0,
      lastGazePositionTime: null,
      lastGazeMetricsTime: null,
      firstGazePositionTime: null,
      hasWebGazer: false,
      gazeSimulatorActive: false,
    };
    this.eventCounts.clear();
    console.log('🧹 Stats réinitialisées');
  }
}

// Export singleton
export const eyeTrackerDebugger = new EyeTrackerDebugger();
