import React from 'react';

export type WeatherScene = 'clear' | 'partly-cloudy' | 'cloudy' | 'fog' | 'rain' | 'snow';

export function resolveWeatherScene(code: number): WeatherScene {
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly-cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rain';
  return 'partly-cloudy';
}

const SKY_GRADIENTS: Record<WeatherScene, { day: string; night: string }> = {
  clear: {
    day: 'radial-gradient(circle at 82% 16%, rgba(255, 200, 87, 0.45) 0%, rgba(255, 152, 56, 0.14) 28%, transparent 56%), linear-gradient(160deg, #0d2b52 0%, #194a7a 46%, #1c314e 100%)',
    night: 'radial-gradient(circle at 80% 18%, rgba(186, 215, 255, 0.22) 0%, transparent 40%), linear-gradient(165deg, #060b18 0%, #0f1b35 55%, #16233d 100%)',
  },
  'partly-cloudy': {
    day: 'radial-gradient(circle at 78% 18%, rgba(255, 210, 115, 0.34) 0%, transparent 44%), linear-gradient(160deg, #172a45 0%, #263f5e 48%, #1a283b 100%)',
    night: 'linear-gradient(165deg, #0b1322 0%, #18263d 55%, #111c2d 100%)',
  },
  cloudy: {
    day: 'linear-gradient(165deg, #1e293b 0%, #334155 48%, #1e2633 100%)',
    night: 'linear-gradient(165deg, #0f172a 0%, #1e293b 55%, #111827 100%)',
  },
  fog: {
    day: 'radial-gradient(circle at 50% 25%, rgba(203, 213, 225, 0.24) 0%, transparent 62%), linear-gradient(180deg, #273444 0%, #3d4d5e 52%, #242f3d 100%)',
    night: 'linear-gradient(180deg, #161f2c 0%, #273545 55%, #17202b 100%)',
  },
  rain: {
    day: 'radial-gradient(circle at 50% 0%, rgba(71, 85, 105, 0.35) 0%, transparent 55%), linear-gradient(170deg, #0f1b2e 0%, #1b2c44 50%, #0d1624 100%)',
    night: 'linear-gradient(170deg, #070e1a 0%, #121f33 55%, #09111e 100%)',
  },
  snow: {
    day: 'radial-gradient(circle at 70% 18%, rgba(186, 230, 253, 0.26) 0%, transparent 50%), linear-gradient(165deg, #14263d 0%, #254160 52%, #18293f 100%)',
    night: 'linear-gradient(165deg, #0a1526 0%, #162942 55%, #0e1b2d 100%)',
  },
};

const CLOUDS = [
  { top: '6%', width: 340, height: 110, delay: '-12s', slow: true, opacity: 0.2 },
  { top: '16%', width: 280, height: 92, delay: '-31s', slow: false, opacity: 0.16 },
  { top: '28%', width: 420, height: 130, delay: '-48s', slow: true, opacity: 0.14 },
  { top: '44%', width: 300, height: 96, delay: '-20s', slow: false, opacity: 0.11 },
];

const RAINDROPS = Array.from({ length: 34 }, (_, i) => ({
  left: `${(i * 3.1 + ((i * 7) % 5)) % 102}%`,
  delay: `${-((i * 0.23) % 1.4).toFixed(2)}s`,
  duration: `${(0.95 + (i % 5) * 0.16).toFixed(2)}s`,
  height: 28 + (i % 4) * 14,
}));

const SNOWFLAKES = Array.from({ length: 32 }, (_, i) => ({
  left: `${(i * 3.3 + ((i * 11) % 7)) % 100}%`,
  delay: `${-((i * 0.71) % 9).toFixed(2)}s`,
  duration: `${(7.5 + (i % 5) * 1.8).toFixed(1)}s`,
  size: 3 + (i % 4) * 2,
}));

const STARS = Array.from({ length: 24 }, (_, i) => ({
  left: `${(i * 4.3 + ((i * 13) % 9)) % 98}%`,
  top: `${(i * 2.9 + ((i * 7) % 11)) % 48}%`,
  size: 1.5 + (i % 3) * 0.9,
  delay: `${((i * 0.55) % 4).toFixed(2)}s`,
}));

interface WeatherBackdropProps {
  code: number;
  isDay: boolean;
}

export const WeatherBackdrop: React.FC<WeatherBackdropProps> = ({ code, isDay }) => {
  const scene = resolveWeatherScene(code);
  const sky = isDay ? SKY_GRADIENTS[scene].day : SKY_GRADIENTS[scene].night;

  return (
    <div
      aria-hidden="true"
      data-weather-scene={scene}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={{
        background: sky,
        transition: 'background 0.8s ease',
      }}
    >
      {/* Sun glow & rays on Clear / Partly Cloudy daytime */}
      {isDay && (scene === 'clear' || scene === 'partly-cloudy') && (
        <div
          className="animate-sh-sun absolute -top-16 right-[8%] h-72 w-72 rounded-full"
          style={{
            background:
              scene === 'clear'
                ? 'radial-gradient(circle, rgba(255,226,122,0.58) 0%, rgba(255,180,68,0.22) 38%, transparent 72%)'
                : 'radial-gradient(circle, rgba(255,222,135,0.42) 0%, rgba(255,185,84,0.14) 36%, transparent 70%)',
            filter: 'blur(6px)',
          }}
        />
      )}

      {/* Twinkling stars on clear / partly cloudy night */}
      {!isDay && (scene === 'clear' || scene === 'partly-cloudy') && (
        <div className="absolute inset-0">
          {STARS.map((s, idx) => (
            <span
              key={idx}
              className="animate-sh-star absolute rounded-full bg-white"
              style={{
                left: s.left,
                top: s.top,
                width: s.size,
                height: s.size,
                animationDelay: s.delay,
              }}
            />
          ))}
        </div>
      )}

      {/* Soft drifting clouds on Cloudy / Partly Cloudy / Rain */}
      {(scene === 'partly-cloudy' || scene === 'cloudy' || scene === 'rain') && (
        <div className="absolute inset-0">
          {CLOUDS.slice(0, scene === 'partly-cloudy' ? 3 : 4).map((c, idx) => (
            <div
              key={idx}
              className={c.slow ? 'animate-sh-cloud-slow absolute' : 'animate-sh-cloud absolute'}
              style={{
                top: c.top,
                left: 0,
                width: c.width,
                height: c.height,
                animationDelay: c.delay,
                opacity: scene === 'cloudy' ? c.opacity * 1.45 : c.opacity,
              }}
            >
              <svg viewBox="0 0 320 110" className="h-full w-full" fill="none">
                <g fill={scene === 'rain' ? '#94a3b8' : '#e2e8f0'} filter="blur(8px)">
                  <ellipse cx="110" cy="68" rx="82" ry="30" />
                  <ellipse cx="178" cy="54" rx="72" ry="36" />
                  <ellipse cx="235" cy="70" rx="64" ry="26" />
                </g>
              </svg>
            </div>
          ))}
        </div>
      )}

      {/* Rolling atmospheric fog bands */}
      {scene === 'fog' && (
        <div className="absolute inset-0">
          {[
            { top: '12%', height: '24%', delay: '0s', opacity: 0.48 },
            { top: '38%', height: '28%', delay: '-6s', opacity: 0.56 },
            { top: '66%', height: '30%', delay: '-11s', opacity: 0.45 },
          ].map((band, idx) => (
            <div
              key={idx}
              className="animate-sh-fog absolute -right-[15%] -left-[15%]"
              style={{
                top: band.top,
                height: band.height,
                animationDelay: band.delay,
                opacity: band.opacity,
                background:
                  'radial-gradient(ellipse at 50% 50%, rgba(226, 232, 240, 0.34) 0%, rgba(148, 163, 184, 0.12) 55%, transparent 78%)',
                filter: 'blur(26px)',
              }}
            />
          ))}
        </div>
      )}

      {/* Slanted falling rain streaks */}
      {scene === 'rain' && (
        <div className="absolute inset-0 opacity-50">
          {RAINDROPS.map((drop, idx) => (
            <span
              key={idx}
              className="animate-sh-rain absolute top-0 w-[1.25px] rounded-full"
              style={{
                left: drop.left,
                height: drop.height,
                animationDelay: drop.delay,
                animationDuration: drop.duration,
                background:
                  'linear-gradient(180deg, rgba(148, 197, 255, 0) 0%, rgba(186, 230, 253, 0.42) 100%)',
              }}
            />
          ))}
        </div>
      )}

      {/* Gently drifting snowflakes */}
      {scene === 'snow' && (
        <div className="absolute inset-0">
          {SNOWFLAKES.map((flake, idx) => (
            <span
              key={idx}
              className="animate-sh-snow absolute top-0 rounded-full bg-white"
              style={{
                left: flake.left,
                width: flake.size,
                height: flake.size,
                animationDelay: flake.delay,
                animationDuration: flake.duration,
                boxShadow: '0 0 8px rgba(255, 255, 255, 0.7)',
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
};
