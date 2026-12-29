import React from 'react';

interface IconProps {
  className?: string;
}

const baseSvgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export const VolumeOnIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M4 9.5h3L11 6v12l-4-3.5H4z" />
    <path d="M14.5 9.2a4 4 0 0 1 0 5.6" />
    <path d="M17.4 6.4a8 8 0 0 1 0 11.2" />
  </svg>
);

export const VolumeOffIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M4 9.5h3L11 6v12l-4-3.5H4z" />
    <path d="M15.5 9.5l5 5" />
    <path d="M20.5 9.5l-5 5" />
  </svg>
);

export const SettingsIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M12.22 2.5h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73v.18a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.72l.15-.1a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73v-.18a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const ChatBubbleIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M7.5 9.5h9M7.5 13h6M12 3c4.97 0 9 3.36 9 7.5S16.97 18 12 18c-.78 0-1.54-.08-2.25-.24L4 21l1.88-4.12C4.72 15.5 3 13.61 3 10.5 3 6.36 7.03 3 12 3Z" />
  </svg>
);

export const SendIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M21 3L10 14" />
    <path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3z" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const DownloadIcon: React.FC<IconProps> = ({ className = 'w-full h-full' }) => (
  <svg {...baseSvgProps} className={className}>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M4 20h16" />
  </svg>
);
