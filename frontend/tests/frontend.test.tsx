import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  formatDuration,
  formatDurationShort,
  formatTimecode,
  minutesSecondsToSec,
  parseTimecode,
  secToMinutesSeconds,
} from '@/lib/utils';
import { normalizeServerEndpoint } from '@/lib/api';
import { RequireAuth } from '@/components/RequireAuth';
import { useAuthStore } from '@/stores/auth';

describe('time formatting helpers', () => {
  it('formats durations incl. hours and overtime', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatDuration(-65)).toBe('-01:05');
  });

  it('round-trips minutes/seconds conversion', () => {
    expect(minutesSecondsToSec(1, 30)).toBe(90);
    expect(secToMinutesSeconds(90)).toEqual({ minutes: 1, seconds: 30 });
    expect(formatDurationShort(3661)).toBe('1j 1m 1s');
  });

  it('parses and formats Resolume timecodes', () => {
    expect(parseTimecode('00:02:30')).toBe(150);
    expect(parseTimecode('02:30')).toBe(150);
    expect(parseTimecode('90')).toBe(90);
    expect(parseTimecode('01:00:00.5')).toBe(3600.5);
    expect(parseTimecode('1:99:00')).toBeNull();
    expect(parseTimecode('abc')).toBeNull();
    expect(formatTimecode(3723.5)).toBe('01:02:03.5');
    expect(formatTimecode(150)).toBe('00:02:30');
  });
});

describe('local server endpoint normalization', () => {
  it('accepts bare host:port, full URLs, and trailing /api', () => {
    expect(normalizeServerEndpoint('192.168.1.20:4310')).toEqual({
      origin: 'http://192.168.1.20:4310',
      apiBase: 'http://192.168.1.20:4310/api',
    });
    expect(normalizeServerEndpoint('http://192.168.1.20:4311/api')).toEqual({
      origin: 'http://192.168.1.20:4311',
      apiBase: 'http://192.168.1.20:4311/api',
    });
    expect(normalizeServerEndpoint('  https://server.local:8443/app ')).toEqual({
      origin: 'https://server.local:8443',
      apiBase: 'https://server.local:8443/api',
    });
  });

  it('rejects empty and non-http inputs', () => {
    expect(normalizeServerEndpoint('')).toBeNull();
    expect(normalizeServerEndpoint('ftp://192.168.1.20:4310')).toBeNull();
    expect(normalizeServerEndpoint('http://')).toBeNull();
  });
});

describe('Button primitive', () => {
  it('renders an accessible button and fires clicks', () => {
    let clicks = 0;
    render(
      <Button onClick={() => clicks++}>
        Mulai show
      </Button>,
    );
    screen.getByRole('button', { name: 'Mulai show' }).click();
    expect(clicks).toBe(1);
  });
});

describe('RequireAuth guard', () => {
  it('redirects unauthenticated users to /login', () => {
    useAuthStore.setState({ user: null, booted: true });
    render(
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route path="/app" element={<div>halaman rahasia</div>} />
          </Route>
          <Route path="/login" element={<div>halaman login</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('halaman login')).toBeTruthy();
    expect(screen.queryByText('halaman rahasia')).toBeNull();
  });
});
