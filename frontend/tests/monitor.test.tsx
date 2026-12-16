import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MonitorPage } from '@/pages/Monitor';

const hoisted = vi.hoisted(() => {
  const handlers = new Map<string, (payload: never) => void>();
  const socket = {
    connected: false,
    on: (ev: string, cb: (payload: never) => void) => handlers.set(ev, cb),
    off: (ev: string) => handlers.delete(ev),
    connect: () => {},
  };
  return { handlers, socket, state: null as unknown };
});

vi.mock('@/lib/socket', () => ({
  getSocket: () => hoisted.socket,
  emitAck: vi.fn(async () => ({ ok: true, data: { state: hoisted.state } })),
}));

class FakeImage {
  static instances: FakeImage[] = [];
  decoding = '';
  onload: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  #src = '';
  set src(v: string) {
    this.#src = v;
    FakeImage.instances.push(this);
  }
  get src() {
    return this.#src;
  }
}

const outputState = {
  phase: 'live',
  status: 'running',
  session: null,
  segment: { id: 1, title: 'Sesi Utama', durationSec: 600 },
  next: { id: 2, title: 'Sesi Berikutnya', durationSec: 300 },
  remainingSec: 500,
  holdElapsedSec: 0,
  displayMode: 'presentation',
  presentationMode: 'presentation',
  pipPosition: 'bottom-right',
  overlayPrompter: false,
  overlayProdNotes: false,
  overlayTechNotes: false,
  presentationLive: null,
};

describe('MonitorPage pure presentation mode', () => {
  beforeEach(() => {
    hoisted.handlers.clear();
    hoisted.state = outputState;
    FakeImage.instances = [];
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => outputState })),
    );
  });

  function renderMonitor() {
    return render(
      <MemoryRouter initialEntries={['/m/token-uji']}>
        <Routes>
          <Route path="/m/:token" element={<MonitorPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('shows only the slide: no logo header, clock, or rundown/next strip', async () => {
    const { container } = renderMonitor();
    await flush();

    // Initial frame preload is in flight; complete it.
    expect(FakeImage.instances.length).toBeGreaterThan(0);
    await act(async () => {
      FakeImage.instances.at(-1)?.onload?.();
    });

    const slide = screen.getByAltText('Slide presentasi yang sedang tayang');
    expect(slide.getAttribute('src')).toContain('/presentation-frame');
    // Pure mode: header (logo + clock) and rundown footer are gone.
    expect(container.querySelector('header')).toBeNull();
    expect(screen.queryByText(/Sesi Berikutnya/)).toBeNull();
    expect(screen.queryByText(/^\d{2}:\d{2}:\d{2}$/)).toBeNull();
    // Not browser-fullscreen in jsdom -> the click-to-fullscreen hint shows.
    expect(screen.getByText('Klik untuk layar penuh')).toBeTruthy();
  });

  it('pure presentation shows NO hold edge or countdown chip while held (clean guest screen)', async () => {
    hoisted.state = { ...outputState, phase: 'hold' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => hoisted.state })),
    );
    const { container } = renderMonitor();
    await flush();
    await act(async () => {
      FakeImage.instances.at(-1)?.onload?.();
    });
    expect(screen.getByAltText('Slide presentasi yang sedang tayang')).toBeTruthy();
    expect(container.querySelector('.hold-edge-indicator')).toBeNull();
    expect(screen.queryByText(/Ditahan · berakhir otomatis/)).toBeNull();
  });

  it('rundown mode still shows the hold edge while held', async () => {
    hoisted.state = { ...outputState, phase: 'hold', displayMode: 'rundown', presentationMode: 'rundown' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => hoisted.state })),
    );
    const { container } = renderMonitor();
    await flush();
    await act(async () => {
      FakeImage.instances.at(-1)?.onload?.();
    });
    await flush();
    expect(container.querySelector('.hold-edge-indicator')).toBeTruthy();
  });

  it('presentation:update preloads the addressed slide immediately, without a REST state fetch', async () => {
    renderMonitor();
    await flush();
    await act(async () => {
      FakeImage.instances.at(-1)?.onload?.();
    });
    const fetchMock = vi.mocked(fetch);
    const fetchesBefore = fetchMock.mock.calls.length;
    const imagesBefore = FakeImage.instances.length;

    const onPresentation = hoisted.handlers.get('presentation:update');
    expect(onPresentation).toBeTruthy();
    await act(async () => {
      onPresentation?.({ frameSeq: 2, slideIndex: 1, presentationId: 9, status: 'live' } as never);
    });

    // A preload for the exact addressed slide started right away...
    expect(FakeImage.instances.length).toBe(imagesBefore + 1);
    expect(FakeImage.instances.at(-1)?.src).toContain('seq=2');
    expect(FakeImage.instances.at(-1)?.src).toContain('slideIndex=1');
    expect(FakeImage.instances.at(-1)?.src).toContain('presentationId=9');
    // ...and no REST /state round-trip happened first.
    expect(fetchMock.mock.calls.length).toBe(fetchesBefore);
  });
});
