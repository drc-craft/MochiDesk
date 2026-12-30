import type { ReactNode } from 'react';

const brandIcon = new URL('../../../src-tauri/icons/128x128.png', import.meta.url).href;

const paths = {
  guide: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  desktop: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2',
  life: 'M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6m-3 12v4m-2-2h4',
  ai: 'M5 6Q5 4 7 4h10q2 0 2 2v12q0 2-2 2H7q-2 0-2-2ZM9 9h6v6H9ZM9 2v2m6-2v2M9 20v2m6-2v2M2 9h3m-3 6h3m14-6h3m-3 6h3',
  voice: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-3 0h6',
  extensions: 'M3 4h7v7H3ZM3 15h7v6H3ZM14 15h7v6h-7ZM17.5 2l4.5 5-4.5 5L13 7Z',
  system: 'M3 6h4m4 0h10M3 18h10m4 0h4M3 12h12m4 0h2M7 4h4v4H7Zm8 6h4v4h-4Zm-2 6h4v4h-4Z',
  theme: 'M12 3a9 9 0 1 0 0 18c5 0-2-6 4-6h2c6 0 4-12-6-12ZM7 12h.1M10 8h.1M15 8h.1M18 11h.1',
  rhythm: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  watch: 'M5 4h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm5 4 5 3-5 3Zm-2 13h8',
  alarm: 'M20 13a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM12 9v4l3 2M3 5l3-3m12 0 3 3M7 19l-2 3m12-3 2 3',
  capture: 'M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4M8 9h8m-4 0v7m-2 0h4',
  memory: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14',
  reload: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  next: 'm9 6 6 6-6 6',
  back: 'm10 5-7 7 7 7m-7-7h18',
  keyboard: 'M2 5h20v14H2Zm4 5h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8',
};

export function HubIcon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function CardTitle({ icon, children }: { icon: keyof typeof paths; children: ReactNode }) {
  return <span className="hub-title"><HubIcon name={icon} />{children}</span>;
}

export function Brand() {
  return <div className="hub-brand">
    <img src={brandIcon} width="32" height="32" alt="" />
    MochiDesk
  </div>;
}
