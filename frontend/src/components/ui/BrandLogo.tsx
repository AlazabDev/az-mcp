import React, { useEffect, useState } from 'react';
import { useBranding } from '@/contexts/BrandingContext';

export interface BrandLogoProps {
  variant: 'sidebar' | 'auth';
  srcOverride?: string | null;
}

const BrandLogo: React.FC<BrandLogoProps> = ({ variant, srcOverride }) => {
  const { logoUrl, dashboardTitle } = useBranding();
  const effectiveUrl = srcOverride !== undefined ? srcOverride : logoUrl;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    setFailedUrl(null);
  }, [effectiveUrl]);

  const showImage = Boolean(effectiveUrl && failedUrl !== effectiveUrl);

  if (variant === 'sidebar') {
    if (showImage && effectiveUrl) {
      return (
        <div className="grid shrink-0 h-7 w-7 place-items-center overflow-hidden rounded-md">
          <img
            src={effectiveUrl}
            alt={dashboardTitle}
            className="h-7 w-7 object-contain"
            onError={() => setFailedUrl(effectiveUrl)}
          />
        </div>
      );
    }

    return (
      <div
        className="grid shrink-0 h-7 w-7 place-items-center rounded-md text-white hub-mono text-[12px] font-semibold"
        style={{
          background: '#FFB900', color: '#030957',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.14)',
        }}
      >
        <span>A</span>
      </div>
    );
  }

  if (showImage && effectiveUrl) {
    return (
      <div
        className="relative grid place-items-center overflow-hidden"
        style={{
          width: 44,
          height: 44,
          borderRadius: 10,
        }}
      >
        <img
          src={effectiveUrl}
          alt={dashboardTitle}
          className="h-full w-full object-contain"
          onError={() => setFailedUrl(effectiveUrl)}
        />
      </div>
    );
  }

  return (
    <div
      className="relative grid place-items-center"
      style={{
        width: 44,
        height: 44,
        borderRadius: 10,
        background: '#030957',
        color: '#FFB900',
      }}
    >
      <span className="hub-mono font-semibold" style={{ fontSize: 18 }}>
        A
      </span>
    </div>
  );
};

export default BrandLogo;
