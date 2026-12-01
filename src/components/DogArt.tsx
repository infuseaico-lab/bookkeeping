/**
 * Illustrations for the Dog theme. Flat, geometric, side view; colours are fixed
 * (a golden coat reads as "dog" whatever the surrounding palette).
 */

const FUR = '#D4924F';
const FUR_SHADE = '#B9763A';
const EAR = '#7A4A26';
const MUZZLE = '#F3DFC3';
const NOSE = '#2A1D16';
const COLLAR = '#3A9D8F';
const TAG = '#F2C94C';

/** A sitting dog. With `letter`, it is carrying an envelope in its mouth. */
export function SittingDog({ className = 'h-24 w-24', letter = false, title }: { className?: string; letter?: boolean; title?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <ellipse cx="66" cy="110" rx="40" ry="4.5" fill="#000" opacity="0.08" />
      {/* tail */}
      <path d="M90 92 C 100 88, 106 80, 104 68" fill="none" stroke={FUR_SHADE} strokeWidth="7" strokeLinecap="round" />
      {/* haunch + back paw */}
      <circle cx="76" cy="88" r="20" fill={FUR_SHADE} />
      <ellipse cx="84" cy="106" rx="12" ry="5" fill={FUR_SHADE} />
      {/* body / chest */}
      <path d="M46 54 C 38 70, 38 92, 44 106 L 80 106 C 86 98, 88 86, 80 76 C 72 64, 62 56, 46 54 Z" fill={FUR} />
      <path d="M46 62 C 42 76, 42 92, 46 104 L 56 104 C 52 92, 52 76, 54 64 Z" fill={MUZZLE} opacity="0.55" />
      {/* front leg + paw */}
      <rect x="50" y="80" width="11" height="26" rx="5.5" fill={FUR} />
      <ellipse cx="54" cy="106" rx="9" ry="4.5" fill={FUR} />
      {/* collar + tag */}
      <path d="M36 56 Q 50 66 64 56" fill="none" stroke={COLLAR} strokeWidth="5" strokeLinecap="round" />
      <circle cx="50" cy="65" r="3.2" fill={TAG} />
      {/* head */}
      <circle cx="46" cy="40" r="18" fill={FUR} />
      <ellipse cx="30" cy="47" rx="12" ry="8.5" fill={MUZZLE} />
      <ellipse cx="20" cy="43.5" rx="4" ry="3.3" fill={NOSE} />
      <path d="M24 52 Q 29 55 34 52" fill="none" stroke={NOSE} strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
      <circle cx="41" cy="35" r="2.8" fill={NOSE} />
      <circle cx="40.2" cy="34.1" r="0.9" fill="#fff" />
      {/* floppy ear */}
      <path d="M50 24 C 64 22, 70 38, 63 54 C 57 50, 52 40, 50 24 Z" fill={EAR} />
      {letter && (
        <g transform="rotate(-12 14 54)">
          <rect x="2" y="46" width="24" height="16" rx="2" fill="#fff" stroke={NOSE} strokeOpacity="0.25" />
          <path d="M3 47 L 14 55 L 25 47" fill="none" stroke={NOSE} strokeOpacity="0.35" strokeWidth="1.4" />
        </g>
      )}
    </svg>
  );
}

/** A paw print, for icons and patterns. */
export function Paw({ className = 'h-5 w-5', color = 'currentColor' }: { className?: string; color?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
      <ellipse cx="12" cy="16" rx="5.2" ry="4.4" fill={color} />
      <ellipse cx="5.6" cy="10.6" rx="2.2" ry="2.8" fill={color} transform="rotate(-18 5.6 10.6)" />
      <ellipse cx="9.4" cy="6.4" rx="2.2" ry="2.9" fill={color} transform="rotate(-6 9.4 6.4)" />
      <ellipse cx="14.6" cy="6.4" rx="2.2" ry="2.9" fill={color} transform="rotate(6 14.6 6.4)" />
      <ellipse cx="18.4" cy="10.6" rx="2.2" ry="2.8" fill={color} transform="rotate(18 18.4 10.6)" />
    </svg>
  );
}

/** A row of paw prints walking across, used as the invoice's top strip in the Dog theme. */
export function PawTrail({ className = '' }: { className?: string }) {
  return <div className={`h-7 bg-brand-600 ${className}`} style={{ backgroundImage: PAW_TRAIL_URL, backgroundRepeat: 'repeat-x', backgroundPosition: 'left center' }} aria-hidden />;
}

const pawSvg = (x: number, y: number, rot: number) =>
  `<g transform='translate(${x} ${y}) rotate(${rot} 12 12) scale(.6)'><ellipse cx='12' cy='16' rx='5.2' ry='4.4'/><ellipse cx='5.6' cy='10.6' rx='2.2' ry='2.8'/><ellipse cx='9.4' cy='6.4' rx='2.2' ry='2.9'/><ellipse cx='14.6' cy='6.4' rx='2.2' ry='2.9'/><ellipse cx='18.4' cy='10.6' rx='2.2' ry='2.8'/></g>`;

export const PAW_TRAIL_URL = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='56' height='28' fill='white' fill-opacity='.35'>${pawSvg(4, 1, 80)}${pawSvg(32, 13, 100)}</svg>`,
)}")`;

/** Scattered paw prints for the sidebar background. */
export const PAW_SCATTER_URL = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' fill='white' fill-opacity='.035'>${pawSvg(12, 18, -20)}${pawSvg(40, 48, 10)}${pawSvg(96, 92, -35)}${pawSvg(124, 124, -5)}${pawSvg(110, 14, 25)}</svg>`,
)}")`;
