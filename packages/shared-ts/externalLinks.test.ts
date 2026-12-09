import { describe, expect, test } from 'bun:test';
import {
  appendQueryParams,
  buildMailtoUrl,
  buildMapsDirectionsUrl,
  buildTelUrl,
  buildUrlWithParams,
  resolveAgainstOrigin,
} from './externalLinks';
import { publicRoutes } from './publicRoutes';

describe('externalLinks & publicRoutes helpers', () => {
  test('buildUrlWithParams and appendQueryParams encode parameters safely without manual ?/& concatenation', () => {
    expect(
      buildUrlWithParams('https://calendar.google.com/calendar/render', {
        action: 'TEMPLATE',
        text: 'Follow Up & Labs',
        empty: '',
        nil: null,
      }),
    ).toBe('https://calendar.google.com/calendar/render?action=TEMPLATE&text=Follow+Up+%26+Labs');

    expect(appendQueryParams('file:///tmp/avatar.jpg', { t: 12345 })).toBe(
      'file:///tmp/avatar.jpg?t=12345',
    );
    expect(appendQueryParams('/uploads/a.png?v=1#top', { t: 99 })).toBe(
      '/uploads/a.png?v=1&t=99#top',
    );
    expect(appendQueryParams('', { t: 1 })).toBe('');
  });

  test('resolveAgainstOrigin joins relative paths without duplicate slashes and preserves full http(s) URLs', () => {
    expect(resolveAgainstOrigin('/health', 'https://api.myclinic.test///')).toBe(
      'https://api.myclinic.test/health',
    );
    expect(resolveAgainstOrigin('external-labs/lab.pdf', 'https://cdn.myclinic.test/files')).toBe(
      'https://cdn.myclinic.test/external-labs/lab.pdf',
    );
    expect(resolveAgainstOrigin('https://other.myclinic.test/doc.pdf', 'https://cdn.myclinic.test')).toBe(
      'https://other.myclinic.test/doc.pdf',
    );
  });

  test('buildMapsDirectionsUrl constructs platform-specific links', () => {
    expect(buildMapsDirectionsUrl({ query: 'Makati Med', platform: 'ios' })).toBe(
      'https://maps.apple.com/?q=Makati+Med',
    );
    expect(
      buildMapsDirectionsUrl({
        lat: 14.5589,
        lng: 121.0145,
        label: 'Makati Med',
        platform: 'android',
      }),
    ).toBe('geo:14.5589,121.0145?q=14.5589%2C121.0145(Makati%20Med)');
    expect(buildMapsDirectionsUrl({ query: 'Makati Med', platform: 'web' })).toBe(
      'https://www.google.com/maps/search/?api=1&query=Makati+Med',
    );
    expect(buildMapsDirectionsUrl({ query: '   ', platform: 'web' })).toBeNull();
  });

  test('buildMailtoUrl and buildTelUrl return null for empty values and encode safely', () => {
    expect(buildMailtoUrl('')).toBeNull();
    expect(buildMailtoUrl('support@myclinic.test', { subject: 'Hello World' })).toBe(
      'mailto:support@myclinic.test?subject=Hello%20World',
    );
    expect(buildTelUrl('')).toBeNull();
    expect(buildTelUrl('  +63 2 8888 1234\r\n')).toBe('tel:+63 2 8888 1234');
  });

  test('publicRoutes new canonical helpers avoid hardcoded fallback hosts', () => {
    expect(publicRoutes.privacyPolicy()).toBe('');
    expect(publicRoutes.privacyPolicy('https://portal.myclinic.test/')).toBe(
      'https://portal.myclinic.test/privacy',
    );
    expect(publicRoutes.termsOfService()).toBe('');
    expect(publicRoutes.termsOfService('https://portal.myclinic.test/')).toBe(
      'https://portal.myclinic.test/terms',
    );
    expect(publicRoutes.staffInvitation('tok 1', { origin: 'https://clinic.myclinic.test/' })).toBe(
      'https://clinic.myclinic.test/invitations/tok%201',
    );
    expect(
      publicRoutes.queueDisplay('acme', 'main-branch', {
        origin: 'https://clinic.myclinic.test/',
        pin: '1234',
      }),
    ).toBe('https://clinic.myclinic.test/queue-display/acme/main-branch?pin=1234');
    expect(publicRoutes.localQueueDisplay()).toBe('/#/queue-display');
    expect(publicRoutes.localQueueDisplay({ origin: 'http://192.168.1.50:8080/' })).toBe(
      'http://192.168.1.50:8080/#/queue-display',
    );
    expect(publicRoutes.mobileJoinDeepLink('VIP888', { scheme: 'myclinic' })).toBe(
      'myclinic://join?code=VIP888',
    );
  });
});
