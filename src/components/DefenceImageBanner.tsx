import React, { useState } from 'react';
import { ExternalLink, Shield } from 'lucide-react';
import { DEFENCE_IMAGERY, DEFENCE_IMAGERY_URL } from '../data/defenceImagery';
import { DefenceImageKey } from '../types/caat';

interface DefenceImageBannerProps {
  imageKey: DefenceImageKey;
  eyebrow?: React.ReactNode;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  compact?: boolean;
  showAttribution?: boolean;
  className?: string;
}

/**
 * Serene, eye-friendly institutional header banner backed by official UK MOD
 * Defence Imagery (Crown Copyright · OGL). Uses a measured navy scrim for
 * WCAG AA+ legibility and a resilient gradient fallback if an image fails.
 */
export const DefenceImageBanner: React.FC<DefenceImageBannerProps> = ({
  imageKey,
  eyebrow,
  title,
  subtitle,
  actions,
  compact = false,
  showAttribution = true,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const asset = DEFENCE_IMAGERY[imageKey] ?? DEFENCE_IMAGERY.cyber;

  return (
    <div
      className={`relative overflow-hidden bg-[#003078] border border-[#b1b4b6] text-white ${
        compact ? 'px-6 py-4' : 'px-6 py-5 sm:py-6'
      } ${className}`}
    >
      {/* Background photograph with calm desaturation/contrast */}
      {!failed ? (
        <img
          src={asset.src}
          alt={asset.alt}
          referrerPolicy="no-referrer"
          loading="eager"
          onError={() => setFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover ${asset.bannerPosition} opacity-65 saturate-[0.82] transition-opacity duration-300 select-none pointer-events-none`}
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-[#0F223D] via-[#1B365D] to-[#274B7A] flex items-center justify-end pr-10 opacity-40 pointer-events-none"
        >
          <Shield className="w-24 h-24 text-white/20" />
        </div>
      )}

      {/* Calm measured horizontal scrim guaranteeing high readability (>=7:1 on left, >=4.5:1 across) */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#0b0c0c]/92 via-[#003078]/84 to-[#1d70b8]/52 pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#0b0c0c]/60 via-transparent to-transparent pointer-events-none"
      />

      {/* Foreground content */}
      <div className="relative z-10 flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          {eyebrow && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-200/95">
              {eyebrow}
            </div>
          )}
          <h1
            className={`${eyebrow ? 'mt-1' : ''} ${
              compact ? 'text-[19px] sm:text-[21px]' : 'text-[22px] sm:text-[26px]'
            } font-bold tracking-tight text-white leading-tight`}
          >
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-[13px] sm:text-[13.5px] text-slate-100/90 leading-relaxed max-w-2xl">
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex flex-col xl:items-end gap-2 shrink-0">
          {actions && (
            <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>
          )}
          {showAttribution && (
            <a
              href={DEFENCE_IMAGERY_URL}
              target="_blank"
              rel="noreferrer"
              title={`${asset.caption} · Ref: ${asset.assetRef} · Open Government Licence v3`}
              className="inline-flex items-center gap-1 text-[10.5px] text-slate-200/85 hover:text-white transition-colors max-w-full min-w-0 no-print"
            >
              <span className="truncate">UK MOD © Crown Copyright · {asset.caption}</span>
              <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-80" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

interface DefenceThumbnailProps {
  imageKey: DefenceImageKey;
  label?: string;
  className?: string;
}

/**
 * Compact flat photographic thumbnail for TLB / operational domain cards.
 */
export const DefenceThumbnail: React.FC<DefenceThumbnailProps> = ({
  imageKey,
  label,
  className = 'h-24',
}) => {
  const [failed, setFailed] = useState(false);
  const asset = DEFENCE_IMAGERY[imageKey] ?? DEFENCE_IMAGERY.cyber;

  return (
    <div className={`relative w-full overflow-hidden bg-[#1B365D] ${className}`}>
      {!failed ? (
        <img
          src={asset.src}
          alt={asset.alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover ${asset.objectPosition} saturate-[0.86] transition-transform duration-300 group-hover:scale-[1.03]`}
        />
      ) : (
        <div
          aria-hidden="true"
          className="w-full h-full bg-gradient-to-br from-[#10243F] to-[#274B7A] flex items-center justify-center"
        >
          <Shield className="w-7 h-7 text-white/30" />
        </div>
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#0b0c0c]/76 via-[#003078]/20 to-transparent"
      />
      {label && (
        <span className="absolute bottom-2 left-3 right-3 text-[11px] font-semibold tracking-tight text-white truncate">
          {label}
        </span>
      )}
    </div>
  );
};
