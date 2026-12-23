import { faqSectionPath, faqTopicPath } from '../../features/faq/faq-model';
import { loadSitemapMetadata, mergeSitemapMetadata } from '../../features/seo/sitemap-metadata';
import { buildFaqSitemapXml } from '../../features/faq/faq-sitemap';
import { resolveFaqCollection } from '../../features/faq/faq-source';

export const revalidate = 86400;
export const dynamic = 'force-dynamic';

/**
 * FAQ 사이트맵.
 *
 * CMS를 읽지 못하면 빈 사이트맵을 하루 캐시하지 않고 503 + `retry-after`로 답한다
 * (후기·칼럼 피드와 같은 판정). 빈 XML을 캐시하면 색인된 주소가 하루 동안
 * 사라진다.
 */
export async function GET(): Promise<Response> {
  const collection = await resolveFaqCollection();
  if (collection.status !== 'ok') {
    return new Response('FAQ 사이트맵을 일시적으로 만들 수 없습니다.', {
      status: 503,
      headers: { 'cache-control': 'no-store', 'retry-after': '300' },
    });
  }

  return new Response(buildFaqSitemapXml(collection.archive.entries, mergeSitemapMetadata(
    await loadSitemapMetadata(['faq']), [
      ...collection.taxonomy.sections.map((section) => [faqSectionPath(section.slug), section] as const),
      ...collection.taxonomy.topics.map((topic) => [faqTopicPath(topic.sectionSlug, topic.slug), topic] as const),
    ],
  )), {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600',
    },
  });
}
