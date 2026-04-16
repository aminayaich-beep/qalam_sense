/**
 * EventBus.ts
 * RÔLE : Système de communication découplé entre tous les modules.
 * Principe : les modules ne se connaissent pas directement.
 * L'eye-tracker émet un événement, le moteur IA l'écoute — sans import direct.
 * Cela permet de remplacer un module sans toucher aux autres.
 * 
 * STICKY EVENTS : Certains événements sont "stickys" - le dernier est mémorisé
 * et rejué pour les nouveaux abonnés. Ex: camera:status, adaptation:apply
 */

 import type { QalamEvent, QalamEventType } from '../../shared/types';
 import { logger } from '../../shared/logger';
 import { eyeTrackerDebugger } from '../eye-tracking/EyeTrackerDebugger';
 
 type EventHandler<T = unknown> = (event: QalamEvent<T>) => void;
 
 // Événements "sticky" — le dernier est mémorisé et rejué pour les nouveaux abonnés
 const STICKY_EVENTS: QalamEventType[] = ['camera:status', 'adaptation:apply'];
 
 class EventBusClass {
   // Map : type d'événement → liste des handlers abonnés
   private handlers = new Map<QalamEventType, EventHandler[]>();
   // Mémoire du dernier événement pour les types "sticky"
   private lastStickyEvent = new Map<QalamEventType, QalamEvent>();
 
   /**
    * S'abonner à un type d'événement
    * @returns Fonction de désabonnement à appeler dans le cleanup
    */
   on<T>(type: QalamEventType, handler: EventHandler<T>): () => void {
     if (!this.handlers.has(type)) {
       this.handlers.set(type, []);
     }
     this.handlers.get(type)!.push(handler as EventHandler);
 
     logger.debug('EventBus', `Abonnement à "${type}"`);

     // ✅ Si c'est un événement sticky et qu'on a le dernier, le rejuer immédiatement
     if (STICKY_EVENTS.includes(type)) {
       const lastEvent = this.lastStickyEvent.get(type);
       if (lastEvent) {
         logger.debug('EventBus', `Replay du dernier événement sticky "${type}"`);
         try {
           (handler as EventHandler)(lastEvent);
         } catch (err) {
           logger.error('EventBus', `Erreur lors du replay de "${type}"`, {
             error: String(err),
           });
         }
       }
     }
 
     // Retourner la fonction de désabonnement
     return () => this.off(type, handler as EventHandler);
   }
 
   /**
    * Se désabonner d'un type d'événement
    */
   off<T>(type: QalamEventType, handler: EventHandler<T>): void {
     const list = this.handlers.get(type);
     if (!list) return;
     const index = list.indexOf(handler as EventHandler);
     if (index !== -1) list.splice(index, 1);
   }
 
   /**
    * Émettre un événement — tous les abonnés sont notifiés
    */
   emit<T>(type: QalamEventType, payload: T, sessionId: string = 'no-session'): void {
     const event: QalamEvent<T> = {
       type,
       payload,
       timestamp: Date.now(),
       sessionId,
     };
 
     logger.debug('EventBus', `Émission "${type}"`, { sessionId });

     // 🧪 Debug : enregistrer les événements
     eyeTrackerDebugger.recordEvent(type);
     if (type === 'gaze:position') {
       eyeTrackerDebugger.recordGazePositionEvent();
     } else if (type === 'gaze:metrics') {
       eyeTrackerDebugger.recordGazeMetricsEvent();
     } else if (type === 'camera:status') {
       eyeTrackerDebugger.recordCameraStatusEvent();
     } else if (type === 'camera:started') {
       eyeTrackerDebugger.recordCameraStartedEvent();
     }

     // ✅ Mémoriser le dernier événement pour les types sticky
     if (STICKY_EVENTS.includes(type)) {
       this.lastStickyEvent.set(type, event);
       logger.debug('EventBus', `Événement sticky "${type}" mémorisé`);
     }
 
     const list = this.handlers.get(type);
     if (!list || list.length === 0) {
       logger.warn('EventBus', `Aucun abonné pour "${type}"`);
       return;
     }
 
     // Notifier tous les abonnés de façon sécurisée (try/catch par handler)
     for (const handler of list) {
       try {
         handler(event as QalamEvent);
       } catch (err) {
         logger.error('EventBus', `Erreur dans handler de "${type}"`, {
           error: String(err),
         });
       }
     }
   }
 
   /**
    * Supprimer tous les abonnements (utile lors du démontage de l'app)
    */
   clear(): void {
     this.handlers.clear();
     this.lastStickyEvent.clear();
     logger.info('EventBus', 'Tous les abonnements supprimés');
   }
 }
 
 // Instance unique — tous les modules partagent le même bus
 export const EventBus = new EventBusClass();