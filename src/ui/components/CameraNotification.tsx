/**
 * CameraNotification.tsx
 * RÔLE : Affiche le statut de la caméra avec animation.
 * États: loading (initialisation) | success (actif) | error (échoué)
 */

import React, { useEffect, useState } from 'react';
import { EventBus } from '../../core/event-bus/EventBus';

interface CameraStatusEvent {
  status: 'loading' | 'success' | 'error';
  message: string;
  sessionId: string;
  timestamp: number;
}

interface CameraNotificationProps {
  sessionId: string;
  onDismiss?: () => void;
}

export const CameraNotification: React.FC<CameraNotificationProps> = ({ sessionId, onDismiss }) => {
  const [status, setStatus] = useState<'loading' | 'success' | 'error' | null>(null);
  const [message, setMessage] = useState('');
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const handleCameraStatus = (event: CameraStatusEvent) => {
      if (event.sessionId === sessionId) {
        setStatus(event.status);
        setMessage(event.message);
        setIsVisible(true);

        // Auto-dismiss après succès
        if (event.status === 'success') {
          const timer = setTimeout(() => {
            setIsVisible(false);
            onDismiss?.();
          }, 3000);
          return () => clearTimeout(timer);
        }
      }
    };

    EventBus.on('camera:status', handleCameraStatus);
    return () => EventBus.off('camera:status', handleCameraStatus);
  }, [sessionId, onDismiss]);

  if (!isVisible || !status) return null;

  const getStyles = () => {
    switch (status) {
      case 'loading':
        return {
          bg: 'linear-gradient(135deg, #3498DB 0%, #2980B9 100%)',
          icon: '⏳',
          iconBg: 'rgba(255, 255, 255, 0.2)',
          text: message || 'Initialisation caméra...',
        };
      case 'success':
        return {
          bg: 'linear-gradient(135deg, #1D9E75 0%, #158C64 100%)',
          icon: '✅',
          iconBg: 'rgba(255, 255, 255, 0.2)',
          text: message,
        };
      case 'error':
        return {
          bg: 'linear-gradient(135deg, #E74C3C 0%, #C0392B 100%)',
          icon: '❌',
          iconBg: 'rgba(255, 255, 255, 0.2)',
          text: message,
        };
    }
  };

  const styles = getStyles();

  return (
    <div
      style={{
        position: 'fixed',
        top: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
        animation: 'slideDown 0.4s ease-out',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '12px 20px',
          background: styles.bg,
          borderRadius: 10,
          boxShadow: '0 8px 32px rgba(0, 0, 0, 0.2)',
          color: '#fff',
          fontSize: '0.9rem',
          fontWeight: 500,
          maxWidth: 380,
          backdropFilter: 'blur(10px)',
        }}
      >
        {/* Icône */}
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            background: styles.iconBg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
            flexShrink: 0,
            animation: status === 'loading' ? 'spin 1s linear infinite' : 'none',
          }}
        >
          {styles.icon}
        </div>

        {/* Texte */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ wordBreak: 'break-word', lineHeight: 1.3 }}>
            {styles.text}
          </div>
        </div>

        {/* Indicateur live pour success */}
        {status === 'success' && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flexShrink: 0,
          }}>
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: '#fff',
                animation: 'pulse 1.5s infinite',
              }}
            />
            <span style={{ fontSize: '0.7rem' }}>LIVE</span>
          </div>
        )}

        {/* Bouton fermer pour erreur */}
        {status === 'error' && (
          <button
            onClick={() => setIsVisible(false)}
            style={{
              background: 'rgba(255, 255, 255, 0.2)',
              border: 'none',
              borderRadius: '50%',
              width: 24,
              height: 24,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#fff',
              fontSize: 14,
              transition: 'background 0.2s',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.3)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.2)'}
          >
            ✕
          </button>
        )}
      </div>

      {/* Animations CSS */}
      <style>{`
        @keyframes slideDown {
          from {
            opacity: 0;
            transform: translateX(-50%) translateY(-20px);
          }
          to {
            opacity: 1;
            transform: translateX(-50%) translateY(0);
          }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
      `}</style>
    </div>
  );
};
