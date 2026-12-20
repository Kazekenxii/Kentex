import React, { useState } from 'react';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

const PALETTES = [
  'from-blue-600 to-indigo-700',
  'from-sky-600 to-blue-700',
  'from-slate-700 to-blue-900',
  'from-indigo-600 to-slate-800',
  'from-cyan-700 to-blue-800',
];

function pickGradient(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash + name.charCodeAt(i)) % PALETTES.length;
  return PALETTES[hash];
}

function getInitials(name: string): string {
  const parts = (name || 'K').trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  size = 'md',
  online = false,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const validSrc = src && /^https?:\/\//i.test(src) && !imgError;

  return (
    <div className={`relative shrink-0 inline-flex ${className}`}>
      {validSrc ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`${SIZE_CLASSES[size]} rounded-full object-cover bg-slate-200 dark:bg-slate-800`}
        />
      ) : (
        <div
          className={`${SIZE_CLASSES[size]} rounded-full bg-gradient-to-br ${pickGradient(
            name
          )} text-white font-display font-semibold flex items-center justify-center select-none`}
          aria-label={name}
        >
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#0B1528]"
          title="Online"
          aria-label="Online"
        />
      )}
    </div>
  );
};
