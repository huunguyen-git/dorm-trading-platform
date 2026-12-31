import { locale, systemText, translate, useTranslation } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { api as request } from '../api/client';
import { dateTime, errorMessage, LoadState } from '../gov/shared';

export type ListingItem = {
  id: string;
  title: string;
  description: string;
  condition: string;
  priceVnd: number;
  listingType: string;
  isCombo: boolean;
  isFree: boolean;
  status: string;
  categoryId: string;
  categoryName: string;
  courseCode: string | null;
  courseName: string | null;
  author: string | null;
  locationCode: string | null;
  locationName: string | null;
  locationText: string | null;
  thumbnailUrl: string | null;
  images: string[];
  itemCount: number;
  seller?: { id: string; displayName: string; reputationScore: number } | null;
  updatedAt?: string;
  createdAt?: string;
};
type ListingPage = {
  items: ListingItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
};

const PAGE_SIZE = 20;
const STATUS_LABEL: Record<string, string> = {
  get NHAP() { return translate('Nháp'); }, get CHO_DUYET() { return translate('Chờ duyệt'); }, get CONG_KHAI() { return translate('Công khai'); }, get GIU_CHO() { return translate('Giữ chỗ'); },
  get DA_RUT() { return translate('Đã rút'); }, get HET_HAN() { return translate('Hết hạn'); }, get AN() { return translate('Đã ẩn'); }, get KET_THUC() { return translate('Kết thúc'); },
};
const price = (value: number) => translate('{0}đ', value.toLocaleString(locale()));

function initialQuery(search: string) {
  const params = new URLSearchParams(search);
  return params.get('q') ?? '';
}

export default function ListingsPage({ search = '' }: { search?: string }) {
  const t = useTranslation();
  const [input, setInput] = useState('');
  const [q, setQ] = useState(() => initialQuery(search));
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data?: ListingPage; error?: string; loading: boolean }>({ loading: true });

  useEffect(() => {
    setInput(initialQuery(search));
    setQ(initialQuery(search));
    setPage(0);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), size: String(PAGE_SIZE) });
    if (q.trim()) params.set('q', q.trim());
    setState({ loading: true });
    void request<ListingPage>(`/listings?${params}`, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ data, loading: false }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ error: errorMessage(error), loading: false }); },
    );
    return () => controller.abort();
  }, [page, q, tick]);

  const data = state.data;
  const items = data?.items ?? [];
  const reload = () => setTick((value) => value + 1);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(input.trim());
    setPage(0);
  }

  return <section className="page-content gov-page">
    <header className="page-heading gov-page-heading">
      <div>
        <p className="eyebrow">{t('TIN ĐĂNG CÔNG KHAI')}</p>
        <h1>{t('Tin đăng')}</h1>
        <p>{t('Tra cứu tin đăng công khai trên hệ thống. Duyệt tin tự động theo bộ kiểm tra trước khi hiển thị.')}</p>
      </div>
    </header>
    <section className="gov-card" aria-label={t('Danh sách tin đăng')}>
      <form className="gov-toolbar" onSubmit={submit}>
        <label className="gov-search" htmlFor="listing-search">{t('Tìm tin đăng')}
          <input id="listing-search" type="search" value={input} onChange={(event) => setInput(event.target.value)}
            placeholder={t('Tiêu đề, mô tả hoặc mã học phần')} />
        </label>
        <button type="submit" className="button">{t('Tìm kiếm')}</button>
        <button type="button" className="button" disabled={state.loading} onClick={reload}>{t('Tải lại')}</button>
      </form>
      <LoadState loading={state.loading} error={state.error} empty={data !== undefined && items.length === 0}
        emptyText={q ? t('Không có tin đăng phù hợp. Hãy đổi từ khóa tìm kiếm.') : t('Chưa có tin đăng công khai.')} reload={reload} />
      {items.length > 0 && <div className="gov-table-wrap">
        <table className="gov-table">
          <caption className="gov-sr-only">{t('Danh sách tin đăng công khai')}</caption>
          <thead><tr>
            <th scope="col">{t('Tin đăng')}</th><th scope="col">{t('Danh mục')}</th><th scope="col">{t('Giá')}</th>
            <th scope="col">{t('Người bán')}</th><th scope="col">{t('Vị trí')}</th><th scope="col">{t('Trạng thái')}</th>
          </tr></thead>
          <tbody>{items.map((item) => <tr key={item.id}>
            <td data-label={t('Tin đăng')}>
              <strong>{item.title}</strong>
              {item.courseCode && <span className="gov-cell-line gov-muted">{item.courseCode}{item.courseName ? ` · ${item.courseName}` : ''}</span>}
            </td>
            <td data-label={t('Danh mục')}>{systemText(item.categoryName)}</td>
            <td data-label={t('Giá')}><span className="gov-points">{item.isFree ? t('Miễn phí') : price(item.priceVnd)}</span></td>
            <td data-label={t('Người bán')}>{item.seller?.displayName ?? '—'}</td>
            <td data-label={t('Vị trí')}>{systemText(item.locationName) || item.locationText || '—'}</td>
            <td data-label={t('Trạng thái')}><span className={`status-badge ${item.status === 'CONG_KHAI' ? 'gov-badge-active' : ''}`}>{STATUS_LABEL[item.status] ?? item.status}</span></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <nav className="gov-pagination" aria-label={t('Phân trang tin đăng')}>
        <span>{data ? t('{0} kết quả · Trang {1}/{2}', data.totalElements, page + 1, Math.max(1, data.totalPages)) : state.loading ? t('Đang tải phân trang…') : t('Không có dữ liệu phân trang.')}</span>
        <div className="gov-actions">
          <button type="button" className="button" disabled={state.loading || page === 0} onClick={() => setPage(page - 1)}>{t('Trước')}</button>
          <button type="button" className="button" disabled={state.loading || !data?.hasNext} onClick={() => setPage(page + 1)}>{t('Sau')}</button>
        </div>
      </nav>
    </section>
  </section>;
}
