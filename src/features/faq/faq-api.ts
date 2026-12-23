import { unstable_cache } from 'next/cache';

import {
  hasInternalContentLinkToken,
  internalContentLinkKeys,
} from '../cms/internal-content-links';
import { sanitizeCmsHtml } from '../cms/raw-html';
import { renderTiptapBody } from '../cms/tiptap-body';
import { firstBodyImageUrl } from '../cms/body-image';
import { metadataImageUrl } from '../seo/cms-metadata';
import {
  FAQ_ALL_CACHE_TAG,
  FAQ_ARCHIVE_CACHE_TAG,
  FAQ_DATA_CACHE_TTL_SECONDS,
} from './faq-cache';
import {
  cleanFaqAnswer,
  cleanFaqQuestion,
  detailedFaqBodyHtml,
  FAQ_INTENTS,
  faqIntentForQuestion,
  faqPublishedInternalLinkPaths,
  faqRelatedContentIds,
  faqRelatedContentKeys,
  type FaqArchive,
  type FaqEntry,
} from './faq-model';
import { faqTaxonomyFromCategories, type FaqTaxonomy } from './faq-registry';
import {
  faqCategoryChain,
  fetchFaqCategories,
  fetchFaqModel,
  fetchFaqPostsPage,
  type FaqWireCategory,
  type FaqWireConfig,
  type FaqWirePost,
} from './faq-wire';

/**
 * FAQ 원장 조회. headnerve `features/faq/faq-api.ts`다.
 *
 * headnerve와 다르게 한 곳: 응답이 글 원장만이 아니라 분류 트리까지 함께 담는다
 * (`FaqCatalog`). headnerve는 트리를 코드(`faq-registry.ts`)에 갖고 있어서 글만
 * 받아 오면 됐다. 이 저장소는 트리도 CMS가 소유하므로(PLAN.md §4.2) 같은 요청·같은
 * 캐시 안에서 둘을 함께 읽어야 화면의 분류와 글이 갈라지지 않는다.
 */
export type FaqCatalog = {
  readonly archive: FaqArchive;
  readonly taxonomy: FaqTaxonomy;
};

export type FaqLoadFailure = 'unconfigured' | 'no-model' | 'upstream';

export type FaqLoadResult =
  | { ok: true; data: FaqCatalog }
  | { ok: false; reason: FaqLoadFailure };

const MAX_PAGES = 10;

type PreparedFaqPost = {
  post: FaqWirePost;
  sectionSlug: string;
  topicSlug: string | null;
  topicName: string | null;
  question: string;
  answer: string;
};

function cmsConfig(): FaqWireConfig | null {
  const apiKey = process.env.ROOTTALE_API_KEY?.trim();
  if (!apiKey || apiKey === 'local_unconfigured') return null;
  return {
    apiKey,
    baseUrl: process.env.ROOTTALE_API_BASE?.trim() || 'https://api.roottale.com',
  };
}

/**
 * 비밀값 게이트는 모든 캐시 바깥에 있어야 한다.
 *
 * `unstable_cache` 엔트리는 배포·환경변수와 무관하게 디스크(`.next/cache`)에 남는다.
 * 게이트를 캐시 안에 두면 키가 있던 실행이 만든 엔트리가 키를 빼고 띄운 실행에서
 * 그대로 되살아난다(로컬에서 목 CMS로 한 번 돌린 뒤 키 없이 띄웠을 때 실측).
 * 상세 조회(`faq-source.resolveFaqDetailCollection`)도 이 판정을 먼저 본다 —
 * 칼럼(`column-api.ts`)과 같은 규칙이다.
 */
export function isFaqCmsConfigured(): boolean {
  return cmsConfig() !== null;
}

/**
 * 캐시되는 fetcher는 비밀값을 인자로 받지 않는다 — `unstable_cache`가 인자에서
 * 캐시 키를 파생시키므로 API 키가 캐시 키 공간으로 들어간다. 공개 로더가 이미
 * 게이트를 통과시켰으므로 여기서는 설정이 반드시 존재한다(칼럼과 같은 규칙).
 */
function requireCmsConfig(): FaqWireConfig {
  const config = cmsConfig();
  if (!config) throw new Error('ROOTTALE_API_KEY 미설정');
  return config;
}

async function allPosts(config: FaqWireConfig): Promise<FaqWirePost[]> {
  const posts: FaqWirePost[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await fetchFaqPostsPage(config, cursor);
    posts.push(...result.items);
    if (!result.hasMore) return posts;
    if (!result.nextCursor || seenCursors.has(result.nextCursor)) {
      throw new Error('FAQ 페이지 커서가 누락되었거나 반복됩니다.');
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  // 잘린 목록을 정상 원장으로 캐시하면 나머지 상세·관련 링크를 삭제된 글로 오인한다.
  throw new Error('FAQ 원장 조회가 페이지 안전 상한에 도달했습니다.');
}

/**
 * 글 하나를 FAQ 주소에 놓을 수 있는지 판정한다.
 *
 * 분류가 정확히 하나 붙어 있고(세부 질환, 또는 질환 없이 진료 영역) 질문·핵심
 * 답변이 있어야 한다. 하나라도 어긋나면 null이고 목록·사이트맵에서 빠진다.
 */
function prepareFaqPost(
  post: FaqWirePost,
  categories: readonly FaqWireCategory[],
  categoryDepth: number,
): PreparedFaqPost | null {
  const selectedCategories = post.terms.filter((term) => term.taxonomy === 'category');
  if (selectedCategories.length !== 1) return null;
  const chain = faqCategoryChain(selectedCategories[0]!.id, categories, categoryDepth);
  if (!chain || chain.length < 1 || chain.length > 2) return null;
  const [section, topicCategory] = chain;
  if (!section) return null;
  if (!post.slug || !post.title || !post.excerpt || post.modelKey !== 'faq') return null;

  const question = cleanFaqQuestion(post.title);
  const answer = cleanFaqAnswer(post.excerpt);
  if (!question || !answer) return null;

  return {
    post,
    sectionSlug: section.slug,
    topicSlug: topicCategory?.slug ?? null,
    topicName: topicCategory?.name ?? null,
    question,
    answer,
  };
}

function entryFromPreparedPost(
  prepared: PreparedFaqPost,
  publishedInternalPaths: ReadonlyMap<string, string>,
): FaqEntry {
  const { post, sectionSlug, topicSlug, topicName, question, answer } = prepared;
  const renderedTiptap = renderTiptapBody(
    post.bodyJson,
    'faq-richtext',
    publishedInternalPaths,
  );
  const sanitizedHtml = hasInternalContentLinkToken(post.bodyJson)
    ? renderedTiptap
    : sanitizeCmsHtml(post.bodyHtml) ?? renderedTiptap;
  const reviewedAt = typeof post.fields.reviewed_at === 'string' && post.fields.reviewed_at.trim()
    ? post.fields.reviewed_at.trim()
    : undefined;
  const classification = typeof post.fields.classification === 'string' &&
    FAQ_INTENTS.includes(post.fields.classification as (typeof FAQ_INTENTS)[number])
    ? post.fields.classification as (typeof FAQ_INTENTS)[number]
    : faqIntentForQuestion(question);
  const displayOrder = typeof post.fields.display_order === 'number' && Number.isFinite(post.fields.display_order)
    ? post.fields.display_order
    : undefined;
  const clinicPerspectiveHtml = typeof post.fields.clinic_perspective === 'string'
    ? sanitizeCmsHtml(post.fields.clinic_perspective) ?? undefined
    : undefined;
  // 관련 콘텐츠 — 어드민 공통 패널(related_posts)이 정본. 옛 모델 필드(related_faqs)는
  // 이관 전 글을 위한 폴백이며 공통 패널에 고른 것이 있으면 무시한다.
  const relatedContentIds = post.relatedPostIds.length > 0
    ? post.relatedPostIds
    : faqRelatedContentIds(post.fields.related_faqs);
  const relatedContentKeys = faqRelatedContentKeys(post.fields.related_content_keys);
  const referencedContentKeys = internalContentLinkKeys(post.bodyJson);

  return {
    contentId: post.id || undefined,
    seo: post.seo,
    shareImageUrl: metadataImageUrl(post.featuredImageUrl) ?? metadataImageUrl(firstBodyImageUrl(post.bodyJson)),
    copiedFrom: post.copiedFrom,
    sectionSlug,
    topicSlug,
    topicName,
    slug: post.slug,
    path: post.path,
    question,
    answer,
    bodyHtml: detailedFaqBodyHtml(answer, sanitizedHtml),
    clinicPerspectiveHtml,
    previousSlugs: post.previousSlugs.length ? post.previousSlugs : undefined,
    relatedContentIds: relatedContentIds.length ? relatedContentIds : undefined,
    relatedContentKeys: relatedContentKeys.length ? relatedContentKeys : undefined,
    referencedContentKeys: referencedContentKeys.length ? referencedContentKeys : undefined,
    reviewedAt,
    displayOrder,
    intent: classification,
    source: 'cms',
    updatedAt: post.updatedAt,
  };
}

/** 관리자 초안도 발행 글과 같은 분류·본문·내부 링크 변환을 사용한다. */
export function faqEntryFromPost(
  post: FaqWirePost,
  categories: readonly FaqWireCategory[],
  publishedEntries: readonly FaqEntry[] = [],
): FaqEntry | null {
  const prepared = prepareFaqPost(post, categories, 2);
  return prepared ? entryFromPreparedPost(prepared, faqPublishedInternalLinkPaths(publishedEntries)) : null;
}

/**
 * 모델 계약이 맞지 않으면 null이다.
 *
 * `faq` 모델이 없거나 `basePath`·`categoryDepth`가 이 라우트(네 단계 `/faq`)와
 * 다르면 이 화면이 그 CMS를 표현할 수 없다. 빈 목록으로 내려보내면 "글이 없다"고
 * 잘못 알리게 되므로 `no-model`로 구분한다.
 */
async function fetchFaqCatalog(options: { readonly fresh?: boolean } = {}): Promise<FaqCatalog | null> {
  const config: FaqWireConfig = { ...requireCmsConfig(), ...(options.fresh ? { fresh: true } : {}) };
  const [model, categories] = await Promise.all([
    fetchFaqModel(config),
    fetchFaqCategories(config),
  ]);
  if (!model || model.basePath !== '/faq' || model.categoryDepth !== 2) return null;
  const posts = await allPosts(config);
  const preparedPosts = posts.flatMap((post) => {
    const prepared = prepareFaqPost(post, categories, model.categoryDepth);
    return prepared ? [prepared] : [];
  });
  const publishedInternalPaths = faqPublishedInternalLinkPaths(preparedPosts.map((prepared) => ({
    sectionSlug: prepared.sectionSlug,
    topicSlug: prepared.topicSlug,
    slug: prepared.post.slug,
    path: prepared.post.path,
    previousSlugs: prepared.post.previousSlugs,
  })));
  return {
    archive: {
      source: 'cms',
      entries: preparedPosts
        .map((prepared) => entryFromPreparedPost(prepared, publishedInternalPaths))
        .sort((a, b) => (a.displayOrder ?? Number.MAX_SAFE_INTEGER) - (b.displayOrder ?? Number.MAX_SAFE_INTEGER)),
    },
    taxonomy: faqTaxonomyFromCategories(categories),
  };
}

const loadCachedFaqCatalog = unstable_cache(
  () => fetchFaqCatalog(),
  // v2: 글 SEO·공유 이미지와 분류의 완전한 SEO 제목을 함께 보관한다.
  ['faq-catalog-v3'],
  {
    revalidate: FAQ_DATA_CACHE_TTL_SECONDS,
    tags: [FAQ_ALL_CACHE_TAG, FAQ_ARCHIVE_CACHE_TAG],
  },
);

/**
 * FAQ 원장과 분류 트리를 읽는다. 모든 공개 화면은 같은 캐시본을 쓴다.
 * `{ fresh: true }`는 명시적으로 최신 데이터가 필요한 조회에만 사용한다.
 * 웹훅은 이 조회 없이 공용 캐시를 즉시 만료한다.
 */
export async function loadFaqCatalog(
  options: { readonly fresh?: boolean } = {},
): Promise<FaqLoadResult> {
  if (!cmsConfig()) return { ok: false, reason: 'unconfigured' };
  try {
    const data = options.fresh ? await fetchFaqCatalog({ fresh: true }) : await loadCachedFaqCatalog();
    return data ? { ok: true, data } : { ok: false, reason: 'no-model' };
  } catch (error) {
    console.error(JSON.stringify({
      message: 'RootTale FAQ CMS 요청 실패',
      error: error instanceof Error ? error.message : String(error),
    }));
    return { ok: false, reason: 'upstream' };
  }
}
