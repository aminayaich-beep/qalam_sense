/**
 * Reader.tsx
 * RÔLE : Page de lecture principale avec intégration du SessionClassifier.
 *
 * FONCTIONNALITÉ CLÉ :
 * - Crée une session de lecture
 * - Intègre le SessionClassifier pour classification automatique après session
 * - Sauvegarde la classification dans le profil pour adaptation future
 *
 * FLUX :
 * 1. Session commence → métriques accumulées par AdaptiveReader
 * 2. Session se termine → SessionClassifier.classify()
 * 3. Classification sauvegardée → Profil mis à jour pour sessions suivantes
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AdaptiveReader } from '../components/AdaptiveReader';
import { SessionRepository } from '../../storage/SessionRepository';
import { ProfileRepository } from '../../storage/ProfileRepository';
import { LocalDB } from '../../storage/LocalDB';
import { Encryptor } from '../../security/Encryptor';
import { ConsentManager } from '../../security/ConsentManager';
import { EventBus } from '../../core/event-bus/EventBus';
import { SessionClassifier } from '../../core/classification/SessionClassifier';
import { ProfileLearner } from '../../core/ai-engine/ProfileLearner';
import { generateId } from '../../shared/utils';
import type {
  StudentProfile,
  TeacherText,
  DifficultySignal,
  GazeMetrics,
  ClassificationOutput,
  AdaptationParams,
  NeurodivergenceType,
} from '../../shared/types';

interface ReaderPageProps {
  profile: StudentProfile;
  text: TeacherText;
  onExit: () => void;
  onProfileUpdated?: (updatedProfile: StudentProfile) => void;
}

// Clé de dérivation fixe pour le stockage local
const LOCAL_DB_PASSWORD = 'qalam-sense-local-key';

// 🔐 CRITIQUE : Salt FIXE pour PBKDF2 (pas aléatoire !)
// Sinon chaque fois qu'on ouvre la DB, la clé sera différente et déchiffrement échouera
const FIXED_SALT = new Uint8Array([
  0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0,
  0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x11, 0x22,
]);

// ✅ Mappage : StudentClassification → NeurodivergenceType[]
// Permet de mettre à jour le diagnostic de l'élève quand une classification est trouvée
function classificationToNeurodivergenceTypes(classification: string): NeurodivergenceType[] {
  const mapping: Record<string, NeurodivergenceType[]> = {
    'dyslexia-visual': ['dyslexia'],
    'attention': ['adhd'],
    'fatigue': [],  // Fatigue seule n'est pas une neurodivergence diagnostiquée
    'line-tracking': [],  // Line-tracking seule n'est pas une neurodivergence
    'mixed': [],  // Garder les types existants (pas d'override)
    'unknown': [],  // Pas de diagnostic
  };
  return mapping[classification] ?? [];
}

export const Reader: React.FC<ReaderPageProps> = ({
  profile,
  text,
  onExit,
  onProfileUpdated
}) => {
  const actualSessionIdRef = useRef<string | null>(null);  // 🔥 L'ID RÉEL de la session en DB
  const repoRef = useRef<SessionRepository | null>(null);
  const profileRepoRef = useRef<ProfileRepository | null>(null);

  // ── État pour la classification ───────────────────────────────────────────
  const [dbReady, setDbReady] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [classification, setClassification] = useState<ClassificationOutput | null>(null);
  const [isClassifying, setIsClassifying] = useState(false);
  const [sessionComplete, setSessionComplete] = useState(false);

  // ── Instances des modules ML ──────────────────────────────────────────────
  const classifierRef = useRef<SessionClassifier>(new SessionClassifier());
  const learnerRef = useRef<ProfileLearner>(new ProfileLearner(profile));

  // ── Accumulation des métriques pendant la session ────────────────────────
  const signalsRef = useRef<DifficultySignal[]>([]);
  const metricsRef = useRef<GazeMetrics[]>([]);

  // ── Vérifier le consentement eye-tracking ─────────────────────────────────
  const consentMgr = new ConsentManager();
  const hasEyeConsent = consentMgr.canUseEyeTracking(profile.id);

  // ── Initialiser LocalDB et s'abonner aux événements ─────────────────────
  useEffect(() => {
    let isMounted = true;

    const init = async () => {
      try {
        const encryptor = new Encryptor();
        // 🔐 Utiliser FIXED_SALT (pas aléatoire) pour cohérence déchiffrement
        await encryptor.deriveKey(LOCAL_DB_PASSWORD, FIXED_SALT);

        const db = new LocalDB(encryptor);
        await db.open();

        if (!isMounted) return;

        repoRef.current = new SessionRepository(db);
        profileRepoRef.current = new ProfileRepository(db);

        // ── Charger la classification existante du profil ───────────────
        const currentProfile = await profileRepoRef.current.findById(profile.id);
        const sessions = await repoRef.current.findByStudent(profile.id);

        // Si le profil a déjà une classification, la restaurer
        if (currentProfile?.classification && currentProfile?.classificationConfidence !== undefined) {
          // Compter les sessions classifiées (sessions avec classification sauvegardée)
          const classifiedSessions = sessions.filter(s => s.classification !== undefined);
          const sessionCount = Math.max(classifiedSessions.length + 1, 1);
          const restoredClassification: ClassificationOutput = {
            classification: currentProfile.classification,
            confidence: currentProfile.classificationConfidence,
            difficultyScores: {
              dyslexia: 0,
              fatigue: 0,
              attention: 0,
              lineTracking: 0,
            },
            recommendedTier: currentProfile.classificationConfidence > 0.7 ? 'strong' :
                           currentProfile.classificationConfidence > 0.5 ? 'moderate' : 'light',
            sessionCount: sessionCount,
            needsMoreData: sessionCount < 2,
          };
          setClassification(restoredClassification);
          // ⚠️ NE PAS créer un nouveau SessionClassifier - garder l'instance existante
          // pour préserver les métriques accumulées des sessions précédentes
        }

        // ── Créer la session de lecture ───────────────────────────────
        const createdSession = await repoRef.current.create({
          studentId: profile.id,
          textId: text.id,
          startedAt: new Date(),
          adaptationsApplied: [],
          averageDifficultyLevel: 0,
          wordsRead: 0,
          language: profile.language,
        });
        actualSessionIdRef.current = createdSession.id;  // 🔥 Stocker l'ID RÉEL

        // ── Émettre événement de début de session ─────────────────────
        EventBus.emit('session:start', {
          id: createdSession.id,
          studentId: profile.id,
          textId: text.id,
        }, createdSession.id);

        // ── S'abonner aux métriques de regard (pour accumulation) ──────
        const unsubMetrics = EventBus.on<GazeMetrics>('gaze:metrics', (event) => {
          metricsRef.current.push(event.payload);
        });

        // ── S'abonner aux signaux de difficulté ───────────────────────
        const unsubDifficulty = EventBus.on<DifficultySignal>('difficulty:detected', (event) => {
          signalsRef.current.push(event.payload);
        });

        if (isMounted) {
          setDbReady(true);
        }

        // ── Cleanup à la fin ─────────────────────────────────────────
        return () => {
          unsubMetrics();
          unsubDifficulty();
        };

      } catch (err) {
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setDbError(msg);
        setDbReady(true);
        console.warn('Reader: DB init failed, continuing without storage:', msg);
      }
    };

    init();

    return () => {
      isMounted = false;
      // ⚠️ NE PLUS émettre session:end ici - handleSessionEnd gère déjà le retour
      // Émettre ici causait un double appel de onExit et le crash removeChild
    };
  }, [profile.id, text.id]);

  // ── Classification en fin de session ────────────────────────────────────
  const handleSessionEnd = useCallback(async (
    wordsRead: number,
    averageDifficulty: number
  ) => {
    // 🔒 Protection contre les appels multiples
    if (!repoRef.current || !actualSessionIdRef.current) {
      return; // Ne pas appeler onExit ici, laisser le cleanup du useEffect
    }

    // Éviter les appels multiples
    if (isClassifying) return;
    setIsClassifying(true);

    try {
      // ── Étape 1 : Enregistrer les métriques dans le classifier d'abord ─
      classifierRef.current.accumulateSessionMetrics(
        signalsRef.current,
        metricsRef.current
      );

      // ── Étape 2 : Classifier le profil de l'élève ──────────────────
      const classificationResult = classifierRef.current.classify();

      // ── Étape 3 : Affiner les seuils avec ProfileLearner ────────────
      const newThreshold = learnerRef.current.refineThreshold();

      // ── Étape 4 : Mettre à jour la session avec classification ──────
      await repoRef.current.update(actualSessionIdRef.current, {
        endedAt: new Date(),
        wordsRead,
        averageDifficultyLevel: averageDifficulty,
      });

      // Sauvegarder la classification dans la session
      await repoRef.current.updateClassification(actualSessionIdRef.current, classificationResult);

      // ── Étape 5 : Mettre à jour le profil élève (optionnel) ──────────
      // Si la DB chiffrée n'est pas disponible, on continue quand même
      if (profileRepoRef.current) {
        // ✅ Mapper classification → neurodivergenceTypes
        // Si une classification est trouvée, mettre à jour le diagnostic
        let updatedNeurodivergenceTypes = profile.neurodivergenceTypes;
        if (classificationResult.classification !== 'unknown' && classificationResult.classification !== 'mixed') {
          // Classification claire et unique → remplacer le diagnostic
          updatedNeurodivergenceTypes = classificationToNeurodivergenceTypes(classificationResult.classification);
        } else if (classificationResult.classification === 'mixed') {
          // Profil mixte → garder les types connus existants
          updatedNeurodivergenceTypes = profile.neurodivergenceTypes;
        }

        const updatedProfile: Partial<StudentProfile> = {
          classification: classificationResult.classification,
          classificationConfidence: classificationResult.confidence,
          adaptationThreshold: newThreshold,
          neurodivergenceTypes: updatedNeurodivergenceTypes, // ✅ Mettre à jour aussi le diagnostic
        };

        try {
          await profileRepoRef.current.update(profile.id, updatedProfile);
        } catch (profileErr) {
          console.warn('Reader: Profile update failed (non-critical):', profileErr);
          // Sauvegarder dans localStorage comme fallback
          try {
            const localProfiles = JSON.parse(localStorage.getItem('qs_student_profiles') || '[]');
            const idx = localProfiles.findIndex((p: StudentProfile) => p.id === profile.id);
            if (idx >= 0) {
              localProfiles[idx] = { ...localProfiles[idx], ...updatedProfile };
              localStorage.setItem('qs_student_profiles', JSON.stringify(localProfiles));
              console.info('📊 Profile saved to localStorage as fallback');
            }
          } catch (localErr) {
            console.warn('Reader: localStorage fallback also failed:', localErr);
          }
        }
      }

      // ── Émettre événement de classification ─────────────────────────
      EventBus.emit('session:classified', {
        sessionId: actualSessionIdRef.current,
        classification: classificationResult,
      }, actualSessionIdRef.current);

      // ── Émettre événement de profil mis à jour (pour les dashboards) ─────
      // ✅ Inclure les neurodivergenceTypes mises à jour
      let updatedNeurodivergenceTypes = profile.neurodivergenceTypes;
      if (classificationResult.classification !== 'unknown' && classificationResult.classification !== 'mixed') {
        updatedNeurodivergenceTypes = classificationToNeurodivergenceTypes(classificationResult.classification);
      }

      EventBus.emit('profile:updated', {
        ...profile,
        classification: classificationResult.classification,
        classificationConfidence: classificationResult.confidence,
        neurodivergenceTypes: updatedNeurodivergenceTypes, // ✅ Inclure le diagnostic mis à jour
      }, profile.id);

      // ── Mettre à jour l'état local ──────────────────────────────────
      setClassification(classificationResult);

      // ── Log pour debugging ─────────────────────────────────────────
      console.info('📊 Session classified:', {
        classification: classificationResult.classification,
        confidence: classificationResult.confidence,
        recommendedTier: classificationResult.recommendedTier,
        sessionCount: classificationResult.sessionCount,
      });

      // Marquer session comme complète
      setSessionComplete(true);

    } catch (err) {
      console.error('Reader: Classification failed:', err);
    } finally {
      // ✅ TRÈS IMPORTANT : toujours remettre à false pour libérer l'UI
      setIsClassifying(false);
    }

    // NOTE: Le compte à rebours est géré par EndScreen (5 secondes)
    // L'élève peut retourner manuellement avec le bouton
  }, [profile.id, onExit, isClassifying]);

  // ── Récupérer les adaptations recommandées pour cette session ───────────
  const getDefaultAdaptationsByProfile = useCallback((): Partial<AdaptationParams> => {
    const adaptations: Partial<AdaptationParams> = {
      fontFamily: 'inherit',
      lineHeight: 1.6,
      letterSpacing: '0.02em',
      wordSpacing: '0.05em',
    };

    // ── Adaptations selon la neurodivergence connue ─────────────────────
    if (profile.neurodivergenceTypes.includes('dyslexia')) {
      // Dyslexie confirmée → adaptations légères dès le départ
      adaptations.fontFamily = 'AtkinsonHyperlegible';
      adaptations.lineHeight = 1.8;
      adaptations.letterSpacing = '0.05em';
      adaptations.wordSpacing = '0.1em';
      adaptations.backgroundColor = '#FFFEF5';
    }

    if (profile.neurodivergenceTypes.includes('adhd')) {
      // TDAH confirmé → réduire les distractions
      adaptations.backgroundColor = '#FAFAFA';
      adaptations.wordSpacing = '0.1em';
      adaptations.letterSpacing = '0.05em';
    }

    // ── Adaptations selon l'âge ────────────────────────────────────────
    if (profile.age <= 8) {
      // Enfants : police plus grande, espacement ample
      adaptations.fontSize = '1.15rem';
      adaptations.lineHeight = 2.0;
    } else if (profile.age <= 12) {
      // Pré-adolescents : légère augmentation
      adaptations.fontSize = '1.05rem';
      adaptations.lineHeight = 1.8;
    }

    return adaptations;
  }, [profile.neurodivergenceTypes, profile.age]);

  const getRecommendedAdaptations = useCallback((): Partial<AdaptationParams> => {
    // Si on a une classification → utiliser les adaptations spécifiques
    if (classification && classification.classification !== 'unknown') {
      const type = classification.classification;
      const tier = classification.recommendedTier;

      // ── Mappage Classification → Adaptations CSS ──────────────────────────
      // CORRESPOND AUX TYPES DU SessionClassifier ET types.ts
      const adaptationPresets: Record<string, Record<string, Partial<AdaptationParams>>> = {
        'dyslexia-visual': {
          light: { fontFamily: 'AtkinsonHyperlegible', lineHeight: 1.8, letterSpacing: '0.05em' },
          moderate: { fontFamily: 'AtkinsonHyperlegible', lineHeight: 2.0, letterSpacing: '0.08em' },
          strong: { fontFamily: 'OpenDyslexic', lineHeight: 2.4, letterSpacing: '0.12em', fontSize: '1.1rem' },
        },
        'fatigue': {
          light: { lineHeight: 1.8, backgroundColor: '#FFFEF5' },
          moderate: { backgroundColor: '#FFF8E7', lineHeight: 1.9 },
          strong: { backgroundColor: '#F0F4FF', lineHeight: 2.0, contrastLevel: 'high' },
        },
        'attention': {
          light: { wordSpacing: '0.1em', letterSpacing: '0.05em', lineHeight: 1.8 },
          moderate: { wordSpacing: '0.15em', letterSpacing: '0.08em', lineHeight: 2.0 },
          strong: { fontFamily: 'OpenDyslexic', wordSpacing: '0.25em', letterSpacing: '0.1em', lineHeight: 2.2 },
        },
        'line-tracking': {
          light: { lineHeight: 1.9, letterSpacing: '0.03em' },
          moderate: { lineHeight: 2.1, letterSpacing: '0.05em', wordSpacing: '0.08em' },
          strong: { lineHeight: 2.3, letterSpacing: '0.08em', wordSpacing: '0.12em' },
        },
        'mixed': {
          light: { fontFamily: 'AtkinsonHyperlegible', lineHeight: 2.0, backgroundColor: '#FFF8E1' },
          moderate: { fontFamily: 'AtkinsonHyperlegible', lineHeight: 2.2, letterSpacing: '0.08em', backgroundColor: '#FFF3CD' },
          strong: { fontFamily: 'OpenDyslexic', lineHeight: 2.4, letterSpacing: '0.1em', backgroundColor: '#F0F4FF', fontSize: '1.1rem' },
        },
      };

      return adaptationPresets[type]?.[tier] ?? getDefaultAdaptationsByProfile();
    }

    // Pas de classification ou 'unknown' → utiliser les adaptations de base du profil
    // Pour 'unknown', appliquer des adaptations légères préventives
    const defaultAdaptations = getDefaultAdaptationsByProfile();
    return {
      ...defaultAdaptations,
      lineHeight: Math.max(defaultAdaptations.lineHeight || 1.6, 1.8),
      letterSpacing: defaultAdaptations.letterSpacing || '0.03em',
    };
  }, [classification, getDefaultAdaptationsByProfile]);

  return (
    <div style={{ minHeight: '100vh', fontFamily: 'inherit' }}>

      {/* Barre de navigation */}
      <nav style={{
        position: 'sticky',
        top: 0,
        zIndex: 100,
        background: 'rgba(255,255,255,0.95)',
        backdropFilter: 'blur(8px)',
        borderBottom: '1px solid #E8E8E6',
        padding: '0.6rem 1.25rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}>
        <button
          onClick={onExit}
          disabled={isClassifying || sessionComplete}
          style={{
            padding: '0.4rem 0.875rem',
            border: '1px solid #D3D1C7',
            borderRadius: 8,
            background: (isClassifying || sessionComplete) ? '#F0F0F0' : 'transparent',
            cursor: (isClassifying || sessionComplete) ? 'not-allowed' : 'pointer',
            fontSize: '0.85rem',
            color: (isClassifying || sessionComplete) ? '#B4B2A9' : '#5F5E5A',
            opacity: (isClassifying || sessionComplete) ? 0.6 : 1,
            transition: 'all 0.2s',
          }}
        >
          {isClassifying ? '💾 Sauvegarde...' : sessionComplete ? '⏳ Retour...' : '← Retour'}
        </button>

        <span style={{ fontSize: '0.85rem', fontWeight: 500, color: '#444441' }}>
          {profile.name} · {text.title}
        </span>

        {/* Indicateur de classification */}
        {classification && (
          <span style={{
            fontSize: '0.7rem',
            padding: '0.25rem 0.5rem',
            background: getClassificationColor(classification.classification),
            color: '#FFF',
            borderRadius: 4,
          }}>
            {formatClassification(classification.classification)}
          </span>
        )}
      </nav>

      {/* Avertissement DB si erreur non bloquante */}
      {dbError && (
        <div style={{
          padding: '0.4rem 1.25rem',
          background: '#FFF8E7',
          borderBottom: '1px solid #F0D080',
          fontSize: '0.78rem',
          color: '#854F0B',
        }}>
          ⚠️ Stockage local indisponible — la session ne sera pas sauvegardée
        </div>
      )}

      {/* Indicateur de classification en cours */}
      {isClassifying && (
        <div style={{
          padding: '0.4rem 1.25rem',
          background: '#E8F4FD',
          borderBottom: '1px solid #B8D4E8',
          fontSize: '0.78rem',
          color: '#1A6B9A',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}>
          <span>🔄</span>
          <span>Classification en cours pour adapter les futures sessions...</span>
        </div>
      )}

      {/* Bannière si consentement caméra manquant */}
      {!hasEyeConsent && (
        <div style={{
          padding: '0.6rem 1.25rem',
          background: '#F1EFE8',
          borderBottom: '1px solid #D3D1C7',
          fontSize: '0.82rem',
          color: '#5F5E5A',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}>
          <span>📷</span>
          <span>
            Le suivi oculaire est désactivé. Le parent doit autoriser la caméra
            depuis l'espace parent pour activer cette fonctionnalité.
          </span>
        </div>
      )}

      {/* Bannière de profil classifié */}
      {classification && (
        <div style={{
          padding: '0.5rem 1.25rem',
          background: getClassificationColor(classification.classification) + '20',
          borderBottom: `1px solid ${getClassificationColor(classification.classification)}40`,
          fontSize: '0.78rem',
          color: '#444',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}>
          <span>📊</span>
          <span>
            <strong>Session {classification.sessionCount}</strong> —
            Profil détecté : <strong>{formatClassification(classification.classification)}</strong>
            {' '}(confiance {Math.round(classification.confidence * 100)}%)
            {' '}| Adaptation : <strong>{classification.recommendedTier}</strong>
          </span>
        </div>
      )}

      {/* Bannière de retour à l'accueil */}
      {sessionComplete && (
        <div style={{
          position: 'fixed',
          bottom: 20,
          left: '50%',
          transform: 'translateX(-50%)',
          background: '#085041',
          color: '#fff',
          padding: '0.875rem 1.5rem',
          borderRadius: 12,
          fontSize: '0.9rem',
          fontWeight: 500,
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          zIndex: 1000,
        }}>
          <span>↩️</span>
          <span>Retour à la sélection des textes...</span>
        </div>
      )}

      {/* Lecteur adaptatif */}
      <div style={{ maxWidth: 680, margin: '0 auto', padding: '2rem 1.5rem' }}>
        {dbReady && actualSessionIdRef.current && (
          <AdaptiveReader
            profile={profile}
            text={text}
            sessionId={actualSessionIdRef.current}
            onSessionEnd={handleSessionEnd}
            onExit={onExit}
            recommendedAdaptations={getRecommendedAdaptations()}
            hasEyeConsent={hasEyeConsent}
            isSaving={isClassifying}
          />
        )}
      </div>
    </div>
  );
};

// ─── Helpers pour l'affichage ──────────────────────────────────────────────

function getClassificationColor(classification: string): string {
  const colors: Record<string, string> = {
    'unknown': '#6B7280',              // Gris
    'dyslexia-visual': '#8B5CF6',     // Violet
    'fatigue': '#F59E0B',             // Orange
    'attention': '#EF4444',           // Rouge
    'line-tracking': '#10B981',       // Vert
    'mixed': '#EC4899',               // Rose
  };
  return colors[classification] ?? '#6B7280';
}

function formatClassification(classification: string): string {
  const labels: Record<string, string> = {
    'unknown': 'Non classifié',
    'dyslexia-visual': 'Dyslexie visuelle',
    'fatigue': 'Fatigue cognitive',
    'attention': 'Difficulté attention',
    'line-tracking': 'Suivi de ligne',
    'mixed': 'Profil mixte',
  };
  return labels[classification] ?? classification;
}