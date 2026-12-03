import { siteVerificationRobotsLines } from '@roottale/cms-client/server';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { siteUrl } from '../../data/site';
import { loadSiteVerificationSettings } from '../../features/seo/site-verification';

export const dynamic = 'force-static';
export const revalidate = 3600;

export async function GET(): Promise<Response> {
  // 기존 robots.ts의 Next.js 출력 규칙·순서·빈 줄을 그대로 유지한다.
  const base = `User-Agent: *\nAllow: /\nDisallow: /preview/\n\nSitemap: ${siteUrl('/sitemap.xml')}\n`;
  let lines: string[] = [];
  try {
    lines = siteVerificationRobotsLines(await loadSiteVerificationSettings());
  } catch (error) {
    // ISR에서 실패 응답을 저장하지 않고 이전 정상본을 유지한다.
    if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw error;
  }
  return new Response(base + (lines.length ? `${lines.join('\n')}\n` : ''), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
