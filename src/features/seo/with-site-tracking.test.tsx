import { renderToStaticMarkup } from 'react-dom/server';
import { notFound, permanentRedirect } from 'next/navigation';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { productionTrackingScript, withSiteTracking } from './with-site-tracking';

const fetchMock = vi.fn();
const host = 'gwangju2020blog.madiclinic.co.kr';
const trackedPage = withSiteTracking(async () => <main>공개 화면</main>);

beforeEach(() => {
  vi.stubEnv('ROOTTALE_API_KEY', 'fixture-key');
  vi.stubEnv('ROOTTALE_API_BASE', 'https://cms.example.test');
  vi.stubEnv('VERCEL_ENV', 'production');
  fetchMock.mockReset().mockImplementation(async () => Response.json({
    siteTracking: { googleTagManagerId: 'GTM-TEST1234' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function runGuardedScript(url: string, options: { iframe?: boolean } = {}): boolean {
  const win: { location: URL; top?: unknown; ran: boolean } = {
    location: new URL(url),
    ran: false,
  };
  win.top = options.iframe ? {} : win;
  new Function('window', productionTrackingScript('window.ran=true;'))(win);
  return win.ran;
}

test('Production 환경은 정식 호스트 가드와 함께 관리자 GTM 스크립트를 출력한다', async () => {
  const html = renderToStaticMarkup(await trackedPage(undefined));
  expect(html).toContain('id="google-tag-manager"');
  expect(html).toContain("'GTM-TEST1234'");
  expect(html).toContain('<main>공개 화면</main>');
  expect(html).not.toContain('GTM-T7TXDQ88');
  expect(runGuardedScript(`https://${host}/column`)).toBe(true);
});

test.each([
  `https://${host}/preview/content/id`,
  `https://${host}/preview/post/id`,
  'https://preview.vercel.app/column',
  'https://preview.roottale.app/column',
  'http://localhost:3000/column',
  `https://www.${host}/column`,
  `https://${host}.example.test/column`,
  `https://${host}:3000/column`,
])('비정식 주소·미리보기 경로 %s에서는 GTM 스크립트가 실행되지 않는다', (url) => {
  expect(runGuardedScript(url)).toBe(false);
});

test('운영 호스트라도 관리자 팝업 iframe 미리보기에는 GTM이 실행되지 않는다', () => {
  expect(runGuardedScript(`https://${host}/column`, { iframe: true })).toBe(false);
});

test.each(['preview', 'development', ''])('%s 환경에는 GTM을 조회하거나 출력하지 않는다', async (environment) => {
  vi.stubEnv('VERCEL_ENV', environment);
  expect(renderToStaticMarkup(await trackedPage(undefined))).not.toContain('googletagmanager.com');
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([undefined, '', 'invalid', 'GTM-<script>'])('비어 있거나 잘못된 GTM ID(%s)는 출력하지 않는다', async (id) => {
  fetchMock.mockResolvedValue(Response.json({ siteTracking: { googleTagManagerId: id } }));
  const html = renderToStaticMarkup(await trackedPage(undefined));
  expect(html).not.toContain('googletagmanager.com');
  expect(html).toContain('<main>공개 화면</main>');
});

test('theme 장애에도 공개 화면을 유지하고 마지막 확인 GTM을 쓴다', async () => {
  fetchMock.mockRejectedValue(new Error('fixture failure'));
  const html = renderToStaticMarkup(await trackedPage(undefined));
  expect(html).toContain('GTM-T7TXDQ88');
  expect(html).toContain('<main>공개 화면</main>');
});

test.each([['404', notFound], ['주소 이동', () => permanentRedirect('/column')]] as const)(
  '%s 판정 전에 GTM을 조회하거나 출력하지 않는다', async (_, interrupt) => {
    const page = withSiteTracking(async () => interrupt());
    await expect(page(undefined)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
