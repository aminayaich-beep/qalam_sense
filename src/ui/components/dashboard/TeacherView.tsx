import { useState, FC, useEffect, useCallback } from 'react';
import { Charts }            from './Charts';
import { TextUpload }        from './TextUpload';
import { SessionRepository } from '../../../storage/SessionRepository';
import { ProfileRepository } from '../../../storage/ProfileRepository';
import { LocalDB }           from '../../../storage/LocalDB';
import { Encryptor }         from '../../../security/Encryptor';
import { authManager }       from '../../../auth/AuthManager';
import { EventBus }          from '../../../core/event-bus/EventBus';
import type { TeacherText, StudentProfile, ReadingSession, NeurodivergenceType, StudentClassification } from '../../../shared/types';

const LOCAL_DB_PASSWORD = 'qalam-sense-local-key';

// 🔐 CRITIQUE : Salt FIXE pour PBKDF2 (pas aléatoire !)
// Sinon chaque fois qu'on ouvre la DB, la clé sera différente et déchiffrement échouera
const FIXED_SALT = new Uint8Array([
  0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0,
  0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x11, 0x22,
]);

type StudentStats = {
  totalSessions: number;
  avgDifficulty: number;
  totalWordsRead: number;
  mostCommonLanguage: string;
};

type TeacherTab = 'overview' | 'texts' | 'students' | 'student-detail';

interface StudentDetail {
  profile: StudentProfile | null;
  stats: StudentStats | null;
  sessions: ReadingSession[];
  loading: boolean;
  notFound: boolean;
}

interface ClassStats {
  studentCount:            number;
  avgDifficultyByLanguage: { ar: number; fr: number };
  adaptationUsagePercent:  number;
  sessionsThisWeek:        number;
}

interface CreatedStudent {
  id:       string;
  name:     string;
  pin:      string;
  age:      number;        // ✅ AJOUT
  language: string;        // ✅ AJOUT
}

interface TeacherViewProps {
  classStats?:    ClassStats;
  texts:          TeacherText[];
  onTextUploaded: (text: Omit<TeacherText, 'id' | 'uploadedAt'>) => void;
  onAssignText:   (textId: string, studentIds: string[]) => void;
  onBack:         () => void;
}

const DEFAULT_STATS: ClassStats = {
  studentCount:            0,
  avgDifficultyByLanguage: { ar: 0, fr: 0 },
  adaptationUsagePercent:  0,
  sessionsThisWeek:        0,
};

const generatePIN = (): string =>
  String(Math.floor(1000 + Math.random() * 9000));

const STORAGE_STUDENTS = 'qs_created_students';

function loadStudents(): CreatedStudent[] {
  try {
    const raw = localStorage.getItem(STORAGE_STUDENTS);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveStudents(students: CreatedStudent[]): void {
  localStorage.setItem(STORAGE_STUDENTS, JSON.stringify(students));
}

// ── Helpers pour affichage ────────────────────────────────────────────────────
// ✅ ALIGNÉ avec StudentClassification enum de shared/types.ts
function classificationLabel(type: string | undefined): string {
  const labels: Record<string, string> = {
    'unknown': 'Non classé',
    'dyslexia-visual': 'Dyslexie visuelle',
    'fatigue': 'Fatigue cognitive',
    'attention': 'Difficulté attention',
    'line-tracking': 'Suivi de ligne',
    'mixed': 'Profil mixte',
  };
  return labels[type ?? ''] ?? 'Non classé';
}

// ✅ ALIGNÉ avec StudentClassification enum de shared/types.ts
function classificationColor(type: string | undefined): string {
  const colors: Record<string, string> = {
    'unknown': '#6B7280',              // Gris
    'dyslexia-visual': '#8B5CF6',     // Violet
    'fatigue': '#F59E0B',             // Orange
    'attention': '#EF4444',           // Rouge
    'line-tracking': '#10B981',       // Vert
    'mixed': '#EC4899',               // Rose
  };
  return colors[type ?? ''] ?? '#6B7280';
}

function tierLabel(confidence?: number): string {
  if (!confidence) return 'Léger';
  if (confidence < 0.45) return 'Léger';
  if (confidence < 0.70) return 'Modéré';
  return 'Fort';
}

// ✅ Composant pour afficher les scores de difficulté (métriques de classification)
const MetricsDisplay: FC<{ 
  scores?: { dyslexia: number; fatigue: number; attention: number; lineTracking: number } 
}> = ({ scores }) => {
  if (!scores) return null;

  const metrics = [
    { label: 'Dyslexie', value: scores.dyslexia, color: '#8B5CF6' },
    { label: 'Fatigue', value: scores.fatigue, color: '#F59E0B' },
    { label: 'Attention', value: scores.attention, color: '#EF4444' },
    { label: 'Suivi ligne', value: scores.lineTracking, color: '#10B981' },
  ];

  return (
    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #E8E8E6' }}>
      <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 8, fontWeight: 500 }}>
        📊 Métriques de classification
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {metrics.map(m => (
          <div key={m.label} style={{ background: '#F8F7F4', borderRadius: 8, padding: '0.6rem 0.75rem' }}>
            <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4, fontWeight: 500 }}>
              {m.label}
            </div>
            {/* Barre de progression */}
            <div style={{
              width: '100%', height: '6px', background: '#E8E8E6', borderRadius: 3, overflow: 'hidden', marginBottom: 2,
            }}>
              <div style={{
                width: `${m.value * 100}%`, height: '100%', background: m.color, transition: 'width 0.3s',
              }} />
            </div>
            {/* Pourcentage */}
            <div style={{ fontSize: '0.7rem', color: '#085041', fontWeight: 600 }}>
              {Math.round(m.value * 100)}%
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

function neurodivergenceLabel(types: string[]): string {
  if (!types || types.length === 0) return 'Aucun';
  const labels: Record<string, string> = {
    dyslexia: 'Dyslexie',
    adhd: 'TDAH',
    dyscalculia: 'Dyscalculie',
    autism: 'Autisme',
    none: 'Aucun',
    unknown: 'Inconnu',
  };
  return types.map(t => labels[t] ?? t).join(', ');
}

export const TeacherView: FC<TeacherViewProps> = ({
  classStats = DEFAULT_STATS,
  texts,
  onTextUploaded,
  onAssignText,
  onBack,
}) => {
  const [activeTab,        setActiveTab]        = useState<TeacherTab>('overview');
  const [studentName,      setStudentName]      = useState('');
  const [studentAge,       setStudentAge]       = useState<number>(10);
  const [studentLanguage,  setStudentLanguage]  = useState<'fr' | 'ar' | 'mixed'>('fr');
  const [selectedInitialClassification, setSelectedInitialClassification] = useState<StudentClassification>('unknown');
  const [createdStudents,  setCreatedStudents]  = useState<CreatedStudent[]>(loadStudents);
  const [dynamicStats, setDynamicStats] = useState<ClassStats>(classStats);
  const [creating,         setCreating]         = useState(false);
  const [copiedId,         setCopiedId]         = useState<string | null>(null);

  const [assigningText,     setAssigningText]    = useState<TeacherText | null>(null);
  const [selectedStudents,  setSelectedStudents] = useState<string[]>([]);

  // Dashboard par élève
  const [selectedStudentDetail, setSelectedStudentDetail] = useState<StudentDetail | null>(null);
  const [selectedSession, setSelectedSession] = useState<ReadingSession | null>(null);

  // ✅ État pour mettre à jour les dashboards automatiquement
  const [needsRefresh, setNeedsRefresh] = useState(false);

  // ✅ Calculer les stats dynamiques (basées sur données chiffrées IndexedDB)
  const computeDynamicStats = useCallback(async () => {
    try {
      // Charger toutes les données chiffrées pour les calculs
      const encryptor = new Encryptor();
      await encryptor.deriveKey(LOCAL_DB_PASSWORD, FIXED_SALT);
      const db = new LocalDB(encryptor);
      await db.open();

      const sessionRepo = new SessionRepository(db);
      const profileRepo = new ProfileRepository(db);

      // Calculer stats par étudiant créé
      let totalArDifficulty = 0;
      let totalFrDifficulty = 0;
      let arCount = 0;
      let frCount = 0;
      let sessionsThisWeekCount = 0;
      let studentsWithAdaptations = 0;
      const now = new Date();
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      for (const student of createdStudents) {
        try {
          const sessions = await sessionRepo.findByStudent(student.id);
          const profile = await profileRepo.findById(student.id);

          // Compter sessions de cette semaine
          const recentSessions = sessions.filter(s => new Date(s.startedAt) >= weekAgo);
          sessionsThisWeekCount += recentSessions.length;

          // Compter élèves avec adaptations (si classification existe ou si adaptations appliquées)
          if (profile?.classification || (recentSessions.length > 0 && recentSessions.some(s => s.adaptationsApplied?.length > 0))) {
            studentsWithAdaptations += 1;
          }

          // Agréger les difficultés par langue
          for (const session of sessions) {
            if (session.language === 'ar') {
              totalArDifficulty += session.averageDifficultyLevel;
              arCount += 1;
            } else {
              totalFrDifficulty += session.averageDifficultyLevel;
              frCount += 1;
            }
          }
        } catch (err) {
          // Erreur pour un étudiant, continuer avec les autres
          console.warn(`Erreur stats pour élève ${student.id}:`, err);
        }
      }

      setDynamicStats({
        studentCount: createdStudents.length,
        avgDifficultyByLanguage: {
          ar: arCount > 0 ? Math.round((totalArDifficulty / arCount) * 100) / 100 : 0.5,
          fr: frCount > 0 ? Math.round((totalFrDifficulty / frCount) * 100) / 100 : 0.5,
        },
        adaptationUsagePercent: createdStudents.length > 0 ? Math.round((studentsWithAdaptations / createdStudents.length) * 100) : 0,
        sessionsThisWeek: sessionsThisWeekCount,
      });
    } catch (err) {
      console.warn('Erreur calcul stats dynamiques:', err);
      // Fallback aux stats par défaut
      setDynamicStats({
        studentCount: createdStudents.length,
        avgDifficultyByLanguage: { ar: 0.5, fr: 0.5 },
        adaptationUsagePercent: 0,
        sessionsThisWeek: 0,
      });
    }
  }, [createdStudents]);

  // ✅ Recalculer les stats dynamiques quand on change d'onglet ou qu'on crée un élève
  useEffect(() => {
    if (activeTab === 'overview') {
      computeDynamicStats();
    }
  }, [activeTab, computeDynamicStats]);

  // ✅ Aussi recalculer à intervalle régulier (30s) quand on est sur l'overview
  useEffect(() => {
    if (activeTab !== 'overview') return;
    const interval = setInterval(() => {
      computeDynamicStats();
    }, 30000);
    return () => clearInterval(interval);
  }, [activeTab, computeDynamicStats]);

  // ✅ Écouter les événements de mise à jour du profil
  useEffect(() => {
    const unsubscribe = EventBus.on<StudentProfile>('profile:updated', (event) => {
      console.info('[TeacherView] Profil mis à jour détecté:', event.payload.name);
      // Rafraîchir les données de l'élève concerné si on est sur sa page détail
      if (selectedStudentDetail?.profile?.id === event.payload.id) {
        loadStudentDetail(event.payload.id);
      }
      // Marquer qu'une mise à jour est nécessaire
      setNeedsRefresh(true);
      // Afficher une notification
      setTimeout(() => setNeedsRefresh(false), 3000);
    });

    // ✅ Écouter aussi les sessions classifiées pour recharger automatiquement
    const unsubscribeClassified = EventBus.on('session:classified', (event) => {
      console.info('[TeacherView] Session classifiée, rechargeant les données...');
      if (selectedStudentDetail?.profile?.id) {
        loadStudentDetail(selectedStudentDetail.profile.id);
      }
    });

    return () => {
      unsubscribe();
      unsubscribeClassified();
    };
  }, [selectedStudentDetail?.profile?.id]);

  // ✅ Recharger automatiquement si on est sur la page détail et que des sessions viennent de se terminer
  // (utile quand on ouvre le dashboard après une session)
  useEffect(() => {
    if (activeTab === 'student-detail' && selectedStudentDetail?.profile?.id) {
      // Recharger les données du profil à chaque affichage de la page détail
      loadStudentDetail(selectedStudentDetail.profile.id);
    }
  }, [activeTab]);

  /**
   * Charge les détails d'un étudiant avec timeout et gestion d'erreur robuste
   * Timeout: 10 secondes max
   */
  const loadStudentDetail = async (studentId: string) => {
    // État de chargement immédiat
    setSelectedStudentDetail({
      profile: null,
      stats: null,
      sessions: [],
      loading: true,
      notFound: false,
    });
    setActiveTab('student-detail');

    // AbortController pour pouvoir annuler les requêtes longues
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), 10000); // 10 secondes

    try {
      const encryptor = new Encryptor();
      // 🔐 Utiliser FIXED_SALT (pas aléatoire) pour cohérence déchiffrement
      await encryptor.deriveKey(LOCAL_DB_PASSWORD, FIXED_SALT);
      const db = new LocalDB(encryptor);
      await db.open();

      const profileRepo = new ProfileRepository(db);
      const sessionRepo = new SessionRepository(db);

      // ⏱️ Wrapper pour ajouter un timeout à chaque opération
      const withTimeout = <T,>(promise: Promise<T>, ms: number = 5000): Promise<T> => {
        return Promise.race([
          promise,
          new Promise<T>((_, reject) =>
            setTimeout(() => reject(new Error('Opération expirée (timeout)')), ms)
          ),
        ]);
      };

      // Récupérer les données avec timeouts individuels (plus robuste)
      const profile = await withTimeout(profileRepo.findById(studentId), 5000);
      const stats = await withTimeout(sessionRepo.getStats(studentId), 5000);
      const sessions = await withTimeout(sessionRepo.findByStudent(studentId), 5000);

      // Si le profil n'existe pas dans la DB chiffrée, chercher dans localStorage
      if (!profile) {
        const storedProfiles = localStorage.getItem('qs_student_profiles');
        if (storedProfiles) {
          try {
            const profilesList = JSON.parse(storedProfiles);
            const foundProfile = profilesList.find((p: StudentProfile) => p.id === studentId);
            if (foundProfile) {
              setSelectedStudentDetail({
                profile: foundProfile,
                stats: stats || { totalSessions: 0, avgDifficulty: 0, totalWordsRead: 0, mostCommonLanguage: 'fr' },
                sessions: sessions?.sort((a, b) =>
                  new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
                ) ?? [],
                loading: false,
                notFound: false,
              });
              clearTimeout(timeoutId);
              return;
            }
          } catch (e) {
            console.warn('Erreur lecture profiles localStorage:', e);
          }
        }

        // Élève non trouvé
        throw new Error('Profil étudiant non trouvé');
      }

      setSelectedStudentDetail({
        profile,
        stats: stats || { totalSessions: 0, avgDifficulty: 0, totalWordsRead: 0, mostCommonLanguage: 'fr' },
        sessions: sessions?.sort((a, b) =>
          new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
        ) ?? [],
        loading: false,
        notFound: false,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const errorMsg = err instanceof Error ? err.message : 'Erreur inconnue';
      const isTimeout = errorMsg.includes('timeout') || errorMsg.includes('expirée');

      console.error('Erreur chargement élève:', err);

      setSelectedStudentDetail({
        profile: null,
        stats: null,
        sessions: [],
        loading: false,
        notFound: true,
      });

      // Afficher une notification d'erreur à l'utilisateur
      if (isTimeout) {
        console.warn('⏱️ Timeout lors du chargement des données. Vérifie ta connexion.');
      } else {
        console.warn('Erreur lors du chargement des données:', errorMsg);
      }
    } finally {
      clearTimeout(timeoutId);
      abortController.abort();
    }
  };

  const tabStyle = (tab: TeacherTab): React.CSSProperties => ({
    padding:      '0.5rem 1.1rem',
    border:       'none',
    borderBottom: activeTab === tab ? '2px solid #1D9E75' : '2px solid transparent',
    background:   'transparent',
    cursor:       'pointer',
    fontWeight:   activeTab === tab ? 500 : 400,
    color:        activeTab === tab ? '#085041' : '#888780',
    fontSize:     '0.9rem',
    transition:   'all 0.15s',
  });

  // ✅ Créer un élève avec âge et langue
  const handleCreateStudent = async () => {
    if (!studentName.trim()) return;
    setCreating(true);
    try {
      const pin = generatePIN();
      const id  = crypto.randomUUID();

      // 1. Créer le compte d'authentification
      await authManager.createStudentAccount(id, studentName.trim(), pin);

      // 2. Créer le profil élève dans la DB chiffrée
      try {
        const encryptor = new Encryptor();
        await encryptor.deriveKey(LOCAL_DB_PASSWORD, FIXED_SALT);
        const db = new LocalDB(encryptor);
        await db.open();
        const profileRepo = new ProfileRepository(db);

        await profileRepo.create({
          name: studentName.trim(),
          age: studentAge,
          neurodivergenceTypes: ['unknown'],
          language: studentLanguage,
          adaptationThreshold: 0.5,
          preferredFont: 'inherit',
          classification: selectedInitialClassification !== 'unknown' ? selectedInitialClassification : undefined,
          classificationConfidence: selectedInitialClassification !== 'unknown' ? 0.9 : undefined,
        });
      } catch (profileErr) {
        console.warn('Impossible de créer le profil dans DB chiffrée, utilisation localStorage:', profileErr);
        // Fallback : sauvegarder le profil dans localStorage
        const storedProfiles = JSON.parse(localStorage.getItem('qs_student_profiles') || '[]');
        storedProfiles.push({
          id,
          name: studentName.trim(),
          age: studentAge,
          neurodivergenceTypes: ['unknown'],
          language: studentLanguage,
          classification: selectedInitialClassification !== 'unknown' ? selectedInitialClassification : undefined,
          classificationConfidence: selectedInitialClassification !== 'unknown' ? 0.9 : undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        localStorage.setItem('qs_student_profiles', JSON.stringify(storedProfiles));
      }

      const newStudent: CreatedStudent = {
        id,
        name:     studentName.trim(),
        pin,
        age:      studentAge,
        language: studentLanguage,
      };

      const updated = [...createdStudents, newStudent];
      setCreatedStudents(updated);
      saveStudents(updated);

      // Réinitialiser le formulaire
      setStudentName('');
      setStudentAge(10);
      setStudentLanguage('fr');
      setSelectedInitialClassification('unknown');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erreur création élève');
    } finally {
      setCreating(false);
    }
  };

  const copyToClipboard = async (student: CreatedStudent) => {
    const textToCopy = `Identifiant : ${student.id}\nPIN : ${student.pin}`;

    try {
      // Essayer d'abord avec l'API moderne
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        setCopiedId(student.id);
        setTimeout(() => setCopiedId(null), 2000);
      } else {
        // Fallback pour les navigateurs plus anciens
        const textArea = document.createElement('textarea');
        textArea.value = textToCopy;
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        textArea.style.top = '-9999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();

        try {
          document.execCommand('copy');
          setCopiedId(student.id);
          setTimeout(() => setCopiedId(null), 2000);
        } catch (fallbackErr) {
          console.error('Fallback copy failed:', fallbackErr);
          alert(`Copier manuellement:\n${textToCopy}`);
        } finally {
          document.body.removeChild(textArea);
        }
      }
    } catch (err) {
      console.error('Erreur copie:', err);
      alert(`Copier manuellement:\n${textToCopy}`);
    }
  };

  const openAssign = (text: TeacherText) => {
    setAssigningText(text);
    setSelectedStudents(text.assignedStudentIds ?? []);
  };

  const toggleStudent = (id: string) => {
    setSelectedStudents(prev =>
      prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]
    );
  };

  const handleConfirmAssign = () => {
    if (!assigningText) return;
    onAssignText(assigningText.id, selectedStudents);
    setAssigningText(null);
  };

  return (
    <div style={{ padding: '1.5rem', fontFamily: 'inherit', maxWidth: 700, margin: '0 auto' }}>

      <button onClick={onBack} style={{
        background: 'none', border: 'none', cursor: 'pointer',
        color: '#888780', fontSize: '0.9rem', marginBottom: '1.25rem', padding: 0,
      }}>← Retour</button>

      <div style={{ marginBottom: '1.25rem' }}>
        <h2 style={{ fontSize: '1.2rem', fontWeight: 600, color: '#085041', margin: 0 }}>
          Tableau de bord enseignant
        </h2>
        <p style={{ fontSize: '0.8rem', color: '#B4B2A9', marginTop: 2 }}>
          Données anonymisées — aucun profil individuel visible
        </p>
      </div>

      {/* Onglets */}
      <div style={{ display: 'flex', borderBottom: '1px solid #E8E8E6', marginBottom: '1.25rem', alignItems: 'center' }}>
        {activeTab === 'student-detail' && (
          <button
            onClick={() => { setActiveTab('students'); setSelectedStudentDetail(null); }}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#888780', fontSize: '0.85rem', marginRight: '0.5rem', padding: 0 }}
          >
            ←
          </button>
        )}
        {activeTab !== 'student-detail' && (
          <>
            <button style={tabStyle('overview')}  onClick={() => setActiveTab('overview')}>Vue d'ensemble</button>
            <button style={tabStyle('texts')}     onClick={() => setActiveTab('texts')}>Textes</button>
            <button style={tabStyle('students')}  onClick={() => setActiveTab('students')}>Mes élèves</button>
          </>
        )}
        {activeTab === 'student-detail' && selectedStudentDetail && selectedStudentDetail.profile && (
          <span style={{ fontSize: '0.9rem', fontWeight: 500, color: '#085041' }}>
            📊 {selectedStudentDetail.profile.name}
          </span>
        )}
      </div>

      {/* ✅ Notification de mise à jour automatique */}
      {needsRefresh && (
        <div style={{
          background: '#E1F5EE',
          border: '1px solid #1D9E75',
          borderRadius: 8,
          padding: '0.75rem 1rem',
          marginBottom: '1rem',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: '0.85rem',
          color: '#085041',
          animation: 'fadeIn 0.3s ease',
        }}>
          <span style={{ fontSize: '1rem' }}>🔄</span>
          <span>
            <strong>Nouvelle session terminée !</strong> Les données sont en cours de mise à jour.
          </span>
        </div>
      )}

      {/* ── Dashboard élève ────────────────────────────────── */}
      {activeTab === 'student-detail' && selectedStudentDetail && (
        <div>
          {/* État de chargement */}
          {selectedStudentDetail.loading && (
            <div style={{
              textAlign: 'center', padding: '3rem 1rem',
              background: '#FAFAF8', borderRadius: 12,
              border: '1px solid #E8E8E6', color: '#888780',
            }}>
              <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>⏳</div>
              <div style={{ fontWeight: 500, fontSize: '0.9rem' }}>Chargement des données...</div>
            </div>
          )}

          {/* État non trouvé */}
          {selectedStudentDetail.notFound && (
            <div style={{
              textAlign: 'center', padding: '2rem 1rem',
              background: '#FEF2F2', borderRadius: 12,
              border: '1px solid #FECACA', color: '#991B1B',
            }}>
              <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>⚠️</div>
              <div style={{ fontWeight: 600, fontSize: '0.95rem', marginBottom: '0.5rem' }}>
                Données non disponibles
              </div>
              <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>
                Cet élève n'a pas encore effectué de session de lecture.
                <br />Les statistiques seront disponibles après sa première lecture.
              </div>
              <button
                onClick={() => { setActiveTab('students'); setSelectedStudentDetail(null); }}
                style={{
                  marginTop: '1rem', padding: '0.5rem 1rem',
                  background: '#1D9E75', color: '#fff',
                  border: 'none', borderRadius: 8,
                  cursor: 'pointer', fontWeight: 500,
                }}
              >
                Retour à la liste
              </button>
            </div>
          )}

          {/* Contenu principal - seulement si profile existe et pas en chargement */}
          {!selectedStudentDetail.loading && !selectedStudentDetail.notFound && selectedStudentDetail.profile && (
            <>
              {/* En-tête élève */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 12, marginBottom: '1.25rem',
                padding: '0.875rem 1rem', background: '#F1EFE8', borderRadius: 12,
              }}>
                <div style={{
                  width: 40, height: 40, borderRadius: '50%', background: '#E1F5EE',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 700, color: '#085041', fontSize: '1rem',
                }}>
                  {selectedStudentDetail.profile.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3 style={{ color: '#085041', fontWeight: 600, fontSize: '1rem', margin: 0 }}>
                    {selectedStudentDetail.profile.name}
                  </h3>
                  <p style={{ fontSize: '0.78rem', color: '#888780', margin: 0 }}>
                    {selectedStudentDetail.profile.age} ans · {selectedStudentDetail.profile.language === 'ar' ? 'Arabe' : selectedStudentDetail.profile.language === 'mixed' ? 'Bilingue' : 'Français'}
                  </p>
                </div>
              </div>

              {/* Classification et Profil */}
              {selectedStudentDetail.profile.classification && (
                <div style={{
                  padding: '1rem 1.25rem',
                  background: classificationColor(selectedStudentDetail.profile.classification) + '15',
                  borderLeft: `4px solid ${classificationColor(selectedStudentDetail.profile.classification)}`,
                  borderRadius: '0 8px 8px 0',
                  marginBottom: '1.25rem',
                }}>
                  <div style={{ marginBottom: '0.5rem' }}>
                    <span style={{
                      fontSize: '0.85rem', padding: '4px 10px',
                      background: classificationColor(selectedStudentDetail.profile.classification),
                      color: '#fff', borderRadius: 20, fontWeight: 500,
                      marginRight: 8, display: 'inline-block',
                    }}>
                      {classificationLabel(selectedStudentDetail.profile.classification)}
                    </span>
                    <span style={{
                      fontSize: '0.85rem', color: '#444441', display: 'inline-block',
                    }}>
                      Niveau: {tierLabel(selectedStudentDetail.profile.classificationConfidence)}
                    </span>
                  </div>
                  {selectedStudentDetail.profile.neurodivergenceTypes && selectedStudentDetail.profile.neurodivergenceTypes.length > 0 && (
                    <div style={{ fontSize: '0.82rem', color: '#444441', marginTop: 4 }}>
                      <strong>Profil connu:</strong> {neurodivergenceLabel(selectedStudentDetail.profile.neurodivergenceTypes)}
                    </div>
                  )}
                  {/* ✅ Afficher les métriques de classification si la dernière session les a */}
                  {selectedStudentDetail.sessions.length > 0 && selectedStudentDetail.sessions[0].classification?.difficultyScores && (
                    <MetricsDisplay scores={selectedStudentDetail.sessions[0].classification.difficultyScores} />
                  )}
                </div>
              )}

              {/* Stats */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 10, marginBottom: '1.25rem' }}>
                <div style={{ background: '#F1EFE8', borderRadius: 10, padding: '0.75rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>Sessions</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 600, color: '#085041' }}>
                    {selectedStudentDetail.stats?.totalSessions ?? 0}
                  </div>
                </div>
                <div style={{ background: '#F1EFE8', borderRadius: 10, padding: '0.75rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>Mots lus</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 600, color: '#085041' }}>
                    {(selectedStudentDetail.stats?.totalWordsRead ?? 0).toLocaleString('fr-FR')}
                  </div>
                </div>
              </div>

              {/* Dernières sessions */}
              {selectedStudentDetail.sessions.length > 0 ? (
                !selectedSession ? (
                  <div>
                    <h4 style={{ fontSize: '0.9rem', fontWeight: 600, color: '#085041', marginBottom: 8 }}>
                      Dernières sessions
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {selectedStudentDetail.sessions.slice(0, 5).map((s, i) => (
                        <div
                          key={s.id}
                          onClick={() => setSelectedSession(s)}
                          style={{
                            padding: '0.75rem 1rem', background: '#F8F7F4',
                            borderRadius: 8, border: '1px solid #E8E8E6',
                            cursor: 'pointer', transition: 'all 0.2s', transform: 'translateY(0)',
                          }}
                          onMouseEnter={(e) => {
                            (e.currentTarget as HTMLDivElement).style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
                            (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-2px)';
                            (e.currentTarget as HTMLDivElement).style.background = '#fff';
                          }}
                          onMouseLeave={(e) => {
                            (e.currentTarget as HTMLDivElement).style.boxShadow = 'none';
                            (e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)';
                            (e.currentTarget as HTMLDivElement).style.background = '#F8F7F4';
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                              <div style={{ fontSize: '0.82rem', fontWeight: 500, color: '#085041' }}>
                                Session {selectedStudentDetail.sessions.length - i}
                              </div>
                              <div style={{ fontSize: '0.75rem', color: '#888780' }}>
                                {new Date(s.startedAt).toLocaleDateString('fr-FR')}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                              <span style={{ fontSize: '0.8rem', color: '#5F5E5A' }}>
                                {s.wordsRead} mots
                              </span>
                              {s.classification && (
                                <span style={{
                                  fontSize: '0.7rem', padding: '2px 8px',
                                  background: classificationColor(s.classification.classification) + '40',
                                  color: classificationColor(s.classification.classification),
                                  borderRadius: 20, fontWeight: 500,
                                }}>
                                  {classificationLabel(s.classification.classification)}
                                </span>
                              )}
                            </div>
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#888780', marginTop: 8, paddingTop: 8, borderTop: '1px solid #E8E8E6' }}>
                            Cliquer pour voir les détails →
                          </div>
                        </div>
                      ))}
                      {selectedStudentDetail.sessions.length > 5 && (
                        <button
                          style={{
                            width: '100%', padding: '0.5rem', border: '1px solid #D3D1C7',
                            borderRadius: 8, background: 'transparent', cursor: 'pointer',
                            fontSize: '0.82rem', color: '#5F5E5A', marginTop: 4,
                          }}
                        >
                          Voir toutes les {selectedStudentDetail.sessions.length} sessions →
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{
                    background: '#fff', borderRadius: 12, border: '1px solid #E8E8E6',
                    padding: '1.25rem',
                  }}>
                    {/* En-tête */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <div>
                        <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#085041', margin: 0 }}>
                          Détails de la session
                        </h3>
                        <p style={{ fontSize: '0.82rem', color: '#888780', margin: '4px 0 0 0' }}>
                          {new Date(selectedSession.startedAt).toLocaleDateString('fr-FR', {
                            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
                          })} à {new Date(selectedSession.startedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                      <button
                        onClick={() => setSelectedSession(null)}
                        style={{
                          background: 'transparent', border: 'none', fontSize: '1.5rem',
                          cursor: 'pointer', color: '#888780',
                        }}
                      >
                        ✕
                      </button>
                    </div>

                    {/* Grille de métriques */}
                    <div style={{
                      display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.25rem',
                    }}>
                      {[
                        { icon: '📖', label: 'Mots lus', value: String(selectedSession.wordsRead) },
                        {
                          icon: '⏱️', label: 'Durée', value: selectedSession.endedAt
                            ? (() => {
                              const ms = new Date(selectedSession.endedAt).getTime() - new Date(selectedSession.startedAt).getTime();
                              const min = Math.floor(ms / 60000);
                              const sec = Math.floor((ms % 60000) / 1000);
                              return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
                            })()
                            : '—'
                        },
                        {
                          icon: '💨', label: 'Vitesse', value: selectedSession.endedAt
                            ? `${Math.round((selectedSession.wordsRead * 60000) / (new Date(selectedSession.endedAt).getTime() - new Date(selectedSession.startedAt).getTime()))} wpm`
                            : '—'
                        },
                        {
                          icon: '📊', label: 'Difficulté', value: selectedSession.averageDifficultyLevel < 0.3 ? 'Faible' : selectedSession.averageDifficultyLevel < 0.6 ? 'Modéré' : 'Élevé',
                          valueColor: selectedSession.averageDifficultyLevel < 0.3 ? '#0F6E56' : selectedSession.averageDifficultyLevel < 0.6 ? '#854F0B' : '#A32D2D'
                        },
                      ].map((m, idx) => (
                        <div key={idx} style={{
                          background: '#F8F7F4', borderRadius: 10, padding: '0.875rem', textAlign: 'center',
                        }}>
                          <div style={{ fontSize: '1.5rem', marginBottom: 6 }}>{m.icon}</div>
                          <div style={{ fontSize: '0.72rem', color: '#888780', marginBottom: 4 }}>{m.label}</div>
                          <div style={{
                            fontWeight: 600, fontSize: '0.95rem', color: m.valueColor ?? '#085041'
                          }}>
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Classification */}
                    {selectedSession.classification && (
                      <div style={{
                        background: classificationColor(selectedSession.classification.classification) + '15',
                        border: `1px solid ${classificationColor(selectedSession.classification.classification)}40`,
                        borderRadius: 10, padding: '0.875rem', marginBottom: '1.25rem',
                      }}>
                        <div style={{
                          fontSize: '0.82rem', fontWeight: 600,
                          color: classificationColor(selectedSession.classification.classification), marginBottom: 8,
                        }}>
                          🎯 Classification
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <div>
                            <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>Profil détecté</div>
                            <div style={{
                              fontWeight: 600, fontSize: '0.9rem',
                              color: classificationColor(selectedSession.classification.classification)
                            }}>
                              {classificationLabel(selectedSession.classification.classification)}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>Confiance</div>
                            <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#085041' }}>
                              {Math.round(selectedSession.classification.confidence * 100)}%
                            </div>
                          </div>
                        </div>
                        <MetricsDisplay scores={selectedSession.classification.difficultyScores} />
                      </div>
                    )}

                    {/* Infos supplémentaires */}
                    <div style={{
                      display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: '1.25rem',
                    }}>
                      {[
                        { label: 'Langue', value: selectedSession.language === 'ar' ? '🇸🇦 Arabe' : '🇫🇷 Français' },
                        { label: 'Adaptations appliquées', value: `${selectedSession.adaptationsApplied.length} style(s)` },
                      ].map((info, idx) => (
                        <div key={idx}>
                          <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>{info.label}</div>
                          <div style={{ fontWeight: 500, fontSize: '0.9rem', color: '#085041' }}>{info.value}</div>
                        </div>
                      ))}
                    </div>

                    {/* Bouton fermeture */}
                    <button
                      onClick={() => setSelectedSession(null)}
                      style={{
                        width: '100%', padding: '0.6rem',
                        background: '#E1F5EE', color: '#085041', border: 'none', borderRadius: 8,
                        fontWeight: 500, fontSize: '0.9rem', cursor: 'pointer',
                      }}
                    >
                      ← Retour à la liste des sessions
                    </button>
                  </div>
                )
              ) : (
                <div style={{
                  textAlign: 'center', padding: '1.5rem',
                  background: '#FAFAF8', borderRadius: 12,
                  border: '1.5px dashed #D3D1C7', color: '#B4B2A9', fontSize: '0.875rem',
                }}>
                  Aucune session enregistrée
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Vue d'ensemble ─────────────────────────────────── */}
      {activeTab === 'overview' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: '1.25rem' }}>
            {[
              { label: 'Élèves créés',           value: String(dynamicStats.studentCount) },
              { label: 'Sessions cette semaine',  value: String(dynamicStats.sessionsThisWeek) },
              { label: 'Élèves avec adaptations', value: `${dynamicStats.adaptationUsagePercent}%` },
              { label: 'Textes uploadés',         value: String(texts.length) },
            ].map((m) => (
              <div key={m.label} style={{ background: '#F1EFE8', borderRadius: 10, padding: '0.875rem 1rem' }}>
                <div style={{ fontSize: '0.75rem', color: '#888780', marginBottom: 4 }}>{m.label}</div>
                <div style={{ fontSize: '1.3rem', fontWeight: 500, color: '#085041' }}>{m.value}</div>
              </div>
            ))}
          </div>
          <Charts
            arDifficulty={dynamicStats.avgDifficultyByLanguage.ar}
            frDifficulty={dynamicStats.avgDifficultyByLanguage.fr}
          />
        </>
      )}

      {/* ── Textes ─────────────────────────────────────────── */}
      {activeTab === 'texts' && (
        <div>
          <TextUpload onUploaded={onTextUploaded} />
          {texts.length > 0 && (
            <div style={{ marginTop: '2rem' }}>
              <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#085041', marginBottom: '0.875rem' }}>
                Textes uploadés
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {texts.map((t) => {
                  const assignedNames = createdStudents
                    .filter(s => (t.assignedStudentIds ?? []).includes(s.id))
                    .map(s => s.name);
                  return (
                    <div key={t.id} style={{
                      padding: '0.875rem 1rem', border: '1px solid #E8E8E6',
                      borderRadius: 10, background: '#fff',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                          <div style={{ fontWeight: 500, fontSize: '0.9rem', color: '#085041' }}>{t.title}</div>
                          <div style={{ fontSize: '0.78rem', color: '#888780', marginTop: 2 }}>
                            {t.language === 'ar' ? 'Arabe' : 'Français'} · {t.targetAge} ans
                          </div>
                          <div style={{ marginTop: 6 }}>
                            {assignedNames.length > 0 ? (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                {assignedNames.map(name => (
                                  <span key={name} style={{
                                    fontSize: '0.72rem', padding: '2px 8px',
                                    background: '#E1F5EE', color: '#085041',
                                    borderRadius: 99, fontWeight: 500,
                                  }}>{name}</span>
                                ))}
                              </div>
                            ) : (
                              <span style={{ fontSize: '0.75rem', color: '#B4B2A9' }}>Non assigné</span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => openAssign(t)}
                          disabled={createdStudents.length === 0}
                          style={{
                            padding: '0.4rem 0.875rem', border: '1px solid #1D9E75',
                            borderRadius: 8, background: '#E1F5EE', color: '#085041',
                            cursor: createdStudents.length > 0 ? 'pointer' : 'not-allowed',
                            fontSize: '0.8rem', fontWeight: 500,
                            whiteSpace: 'nowrap', flexShrink: 0, marginLeft: 12,
                          }}
                        >Assigner</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Mes élèves ─────────────────────────────────────── */}
      {activeTab === 'students' && (
        <div>
          <p style={{ fontSize: '0.875rem', color: '#5F5E5A', marginBottom: '1.25rem', lineHeight: 1.6 }}>
            Créez un compte pour chaque élève. L'identifiant et le PIN sont à remettre à l'élève et à son parent.
          </p>

          {/* ✅ Formulaire enrichi avec âge + langue */}
          <div style={{
            background: '#F8F7F4', borderRadius: 12,
            padding: '1.25rem', marginBottom: '1.5rem',
            border: '1px solid #E8E8E6',
          }}>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', color: '#085041', marginBottom: '1rem' }}>
              Nouvel élève
            </div>

            {/* Prénom */}
            <div style={{ marginBottom: '0.875rem' }}>
              <label style={labelStyle}>Prénom</label>
              <input
                type="text"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateStudent()}
                placeholder="Ex : Yasmine"
                style={inputStyle}
              />
            </div>

            {/* Âge + Langue sur la même ligne */}
            <div style={{ display: 'flex', gap: 12, marginBottom: '1rem' }}>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>Âge</label>
                <input
                  type="number"
                  min={5} max={18}
                  value={studentAge}
                  onChange={(e) => setStudentAge(Number(e.target.value))}
                  style={{ ...inputStyle, textAlign: 'center' }}
                />
              </div>
              <div style={{ flex: 2 }}>
                <label style={labelStyle}>Langue principale</label>
                <select
                  value={studentLanguage}
                  onChange={(e) => setStudentLanguage(e.target.value as 'fr' | 'ar' | 'mixed')}
                  style={{ ...inputStyle, cursor: 'pointer' }}
                >
                  <option value="fr">Français</option>
                  <option value="ar">Arabe (عربي)</option>
                  <option value="mixed">Bilingue (AR/FR)</option>
                </select>
              </div>
            </div>

            {/* Classification initiale détectée (si connue) */}
            <div style={{ marginBottom: '1rem' }}>
              <label style={labelStyle}>Classification initiale (symptômes détectés si connus)</label>
              <div style={{
                display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8,
                padding: '0.75rem', background: '#fff', border: '1px solid #E8E8E6', borderRadius: 8,
              }}>
                {(
                  [
                    { id: 'unknown' as StudentClassification, label: 'À déterminer', icon: '?' },
                    { id: 'dyslexia-visual' as StudentClassification, label: 'Dyslexie visuelle', icon: '🟣' },
                    { id: 'fatigue' as StudentClassification, label: 'Fatigue cognitive', icon: '🟠' },
                    { id: 'attention' as StudentClassification, label: 'Attention/TDAH', icon: '🔴' },
                    { id: 'line-tracking' as StudentClassification, label: 'Suivi de ligne', icon: '🟢' },
                    { id: 'mixed' as StudentClassification, label: 'Profil mixte', icon: '🩷' },
                  ]
                ).map((option) => (
                  <label key={option.id} style={{
                    display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: '0.85rem', fontWeight: 400,
                    padding: '0.5rem 0.75rem', borderRadius: 6,
                    background: selectedInitialClassification === option.id ? '#E1F5EE' : 'transparent',
                    border: selectedInitialClassification === option.id ? '1px solid #1D9E75' : '1px solid transparent',
                  }}>
                    <input
                      type="radio"
                      name="initialClassification"
                      checked={selectedInitialClassification === option.id}
                      onChange={() => setSelectedInitialClassification(option.id)}
                      style={{
                        width: 16, height: 16, cursor: 'pointer', accentColor: '#1D9E75',
                      }}
                    />
                    <span>{option.icon} {option.label}</span>
                  </label>
                ))}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#888780', marginTop: 6, fontStyle: 'italic' }}>
                ℹ️ Cette classification active les adaptations adaptées dès la 1ère session (confiance 90%)
              </div>
            </div>

            <button
              onClick={handleCreateStudent}
              disabled={!studentName.trim() || creating}
              style={{
                width: '100%', padding: '0.6rem',
                background: studentName.trim() ? '#1D9E75' : '#D3D1C7',
                color: '#fff', border: 'none', borderRadius: 8,
                fontWeight: 500, fontSize: '0.9rem',
                cursor: studentName.trim() ? 'pointer' : 'not-allowed',
              }}
            >
              {creating ? 'Création...' : '+ Créer le compte élève'}
            </button>
          </div>

          {/* Liste élèves */}
          {createdStudents.length === 0 ? (
            <div style={{
              textAlign: 'center', padding: '2rem',
              background: '#FAFAF8', borderRadius: 12,
              border: '1.5px dashed #D3D1C7', color: '#B4B2A9', fontSize: '0.875rem',
            }}>
              Aucun élève créé pour l'instant
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {createdStudents.map((s) => (
                <div key={s.id} style={{
                  padding: '0.875rem 1rem',
                  background: '#fff', border: '1px solid #E8E8E6', borderRadius: 10,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <div>
                      <span style={{ fontWeight: 600, fontSize: '0.95rem', color: '#085041' }}>
                        {s.name}
                      </span>
                      <span style={{ fontSize: '0.78rem', color: '#888780', marginLeft: 8 }}>
                        {s.age} ans · {s.language === 'ar' ? 'Arabe' : s.language === 'fr' ? 'Français' : 'Bilingue'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        onClick={() => loadStudentDetail(s.id)}
                        disabled={selectedStudentDetail?.loading}
                        style={{
                          padding: '0.4rem 0.875rem',
                          border: '1px solid #1D9E75', borderRadius: 6,
                          background: selectedStudentDetail?.loading ? '#D3D1C7' : '#E1F5EE',
                          color: '#085041',
                          cursor: selectedStudentDetail?.loading ? 'not-allowed' : 'pointer',
                          fontSize: '0.8rem', fontWeight: 500,
                          opacity: selectedStudentDetail?.loading ? 0.6 : 1,
                        }}
                      >
                        {selectedStudentDetail?.loading ? '⏳ Chargement...' : '📊 Dashboard'}
                      </button>
                      <span style={{
                        fontSize: '1rem', fontWeight: 700, color: '#1D9E75',
                        fontFamily: 'monospace', letterSpacing: '0.15rem',
                      }}>
                        PIN : {s.pin}
                      </span>
                      <button
                        onClick={() => copyToClipboard(s)}
                        style={{
                          padding: '0.35rem 0.6rem',
                          border: '1px solid #D3D1C7', borderRadius: 6,
                          background: copiedId === s.id ? '#E1F5EE' : 'transparent',
                          color: copiedId === s.id ? '#085041' : '#5F5E5A',
                          cursor: 'pointer', fontSize: '0.78rem',
                        }}
                      >
                        {copiedId === s.id ? '✓ Copié' : 'Copier'}
                      </button>
                    </div>
                  </div>
                  <div style={{
                    fontSize: '0.72rem', color: '#5F5E5A', fontFamily: 'monospace',
                    background: '#F1EFE8', borderRadius: 6, padding: '3px 8px',
                    overflowX: 'auto', whiteSpace: 'nowrap',
                  }}>
                    ID : {s.id}
                  </div>
                </div>
              ))}
              <p style={{ fontSize: '0.78rem', color: '#B4B2A9', marginTop: 4, lineHeight: 1.5 }}>
                ⚠️ Notez bien les PINs — ils ne sont pas récupérables.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Modal assignation ───────────────────────────────── */}
      {assigningText && (
        <div style={{
          position: 'fixed', inset: 0,
          background: 'rgba(0,0,0,0.4)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 200,
        }}>
          <div style={{
            background: '#fff', borderRadius: 16,
            padding: '1.5rem', width: 360, maxWidth: '90vw',
          }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#085041', marginBottom: 4 }}>
              Assigner "{assigningText.title}"
            </h3>
            <p style={{ fontSize: '0.8rem', color: '#888780', marginBottom: '1rem' }}>
              Sélectionnez les élèves qui liront ce texte
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: '1.25rem' }}>
              {createdStudents.map((s) => (
                <label key={s.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '0.6rem 0.875rem',
                  border: `1.5px solid ${selectedStudents.includes(s.id) ? '#1D9E75' : '#E8E8E6'}`,
                  borderRadius: 8, cursor: 'pointer',
                  background: selectedStudents.includes(s.id) ? '#F0FBF6' : '#fff',
                  transition: 'all 0.15s',
                }}>
                  <input
                    type="checkbox"
                    checked={selectedStudents.includes(s.id)}
                    onChange={() => toggleStudent(s.id)}
                    style={{ accentColor: '#1D9E75', width: 16, height: 16 }}
                  />
                  <span style={{ fontWeight: 500, fontSize: '0.9rem', color: '#085041' }}>
                    {s.name}
                  </span>
                  <span style={{ fontSize: '0.78rem', color: '#888780', marginLeft: 'auto' }}>
                    {s.age} ans
                  </span>
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setAssigningText(null)} style={{
                flex: 1, padding: '0.6rem', border: '1px solid #D3D1C7',
                borderRadius: 8, background: 'transparent', cursor: 'pointer',
                fontSize: '0.9rem', color: '#5F5E5A',
              }}>Annuler</button>
              <button onClick={handleConfirmAssign} style={{
                flex: 1, padding: '0.6rem', border: 'none', borderRadius: 8,
                background: '#1D9E75', color: '#fff',
                cursor: 'pointer', fontSize: '0.9rem', fontWeight: 500,
              }}>Confirmer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: '0.8rem',
  fontWeight: 500, color: '#444441', marginBottom: 4,
};

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '0.55rem 0.75rem',
  border: '1px solid #D3D1C7', borderRadius: 8,
  fontSize: '0.9rem', outline: 'none', boxSizing: 'border-box',
};