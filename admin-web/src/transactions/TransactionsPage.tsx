import { locale, translate, useTranslation } from '../i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { api as request } from '../api/client';
import { dateTime, errorMessage, LoadState } from '../gov/shared';

type Counts = {
  all: number; actionRequired: number; yeuCau: number; giuCho: number; dangGiao: number;
  choXacNhan: number; choXuLy: number; hoanTat: number; huy: number;
};
type AdminTransaction = {
  id: string;
  listingId: string;
  listingTitle: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  agreedPriceVnd: number;
  status: string;
  appointmentAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
};
type AdminTransactionPage = {
  items: AdminTransaction[];
  counts: Counts;
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
};

const PAGE_SIZE = 20;
const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', get label() { return translate('Tất cả trạng thái'); } },
  { value: 'YEU_CAU', get label() { return translate('Yêu cầu'); } },
  { value: 'GIU_CHO', get label() { return translate('Giữ chỗ'); } },
  { value: 'DANG_GIAO', get label() { return translate('Đang giao'); } },
  { value: 'CHO_XAC_NHAN', get label() { return translate('Chờ xác nhận'); } },
  { value: 'CHO_XU_LY', get label() { return translate('Chờ xử lý'); } },
  { value: 'HOAN_TAT', get label() { return translate('Hoàn tất'); } },
  { value: 'HUY', get label() { return translate('Đã hủy'); } },
];
const STATUS_LABEL: Record<string, string> = Object.fromEntries(
  STATUS_OPTIONS.filter((option) => option.value).map((option) => [option.value, option.label]),
);
const price = (value: number) => translate('{0}đ', value.toLocaleString(locale()));

export default function TransactionsPage() {
  const t = useTranslation();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data?: AdminTransactionPage; error?: string; loading: boolean }>({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), size: String(PAGE_SIZE) });
    if (status) params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    setState({ loading: true });
    void request<AdminTransactionPage>(`/admin/transactions?${params}`, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ data, loading: false }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ error: errorMessage(error), loading: false }); },
    );
    return () => controller.abort();
  }, [page, q, status, tick]);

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
        <p className="eyebrow">{t('TOÀN HỆ THỐNG')}</p>
        <h1>{t('Giao dịch')}</h1>
        <p>{t('Tra cứu giao dịch giữa người mua và người bán trên toàn hệ thống.')}</p>
      </div>
    </header>
    <section className="gov-card" aria-label={t('Danh sách giao dịch')}>
      <form className="gov-toolbar" onSubmit={submit}>
        <label className="gov-search" htmlFor="transaction-search">{t('Tìm giao dịch')}
          <input id="transaction-search" type="search" value={input} onChange={(event) => setInput(event.target.value)}
            placeholder={t('Tiêu đề tin đăng, tên người mua hoặc người bán')} />
        </label>
        <label htmlFor="transaction-status">{t('Trạng thái')}
          <select id="transaction-status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
            {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button type="submit" className="button">{t('Tìm kiếm')}</button>
        <button type="button" className="button" disabled={state.loading} onClick={reload}>{t('Tải lại')}</button>
      </form>
      <LoadState loading={state.loading} error={state.error} empty={data !== undefined && items.length === 0}
        emptyText={q || status ? t('Không có giao dịch phù hợp bộ lọc.') : t('Chưa có giao dịch nào.')} reload={reload} />
      {items.length > 0 && <div className="gov-table-wrap">
        <table className="gov-table">
          <caption className="gov-sr-only">{t('Danh sách giao dịch toàn hệ thống')}</caption>
          <thead><tr>
            <th scope="col">{t('Tin đăng')}</th><th scope="col">{t('Người mua')}</th><th scope="col">{t('Người bán')}</th>
            <th scope="col">{t('Giá thỏa thuận')}</th><th scope="col">{t('Trạng thái')}</th><th scope="col">{t('Tạo lúc')}</th>
          </tr></thead>
          <tbody>{items.map((item) => <tr key={item.id}>
            <td data-label={t('Tin đăng')}><strong>{item.listingTitle}</strong></td>
            <td data-label={t('Người mua')}>{item.buyerName}</td>
            <td data-label={t('Người bán')}>{item.sellerName}</td>
            <td data-label={t('Giá thỏa thuận')}><span className="gov-points">{item.agreedPriceVnd === 0 ? t('Miễn phí') : price(item.agreedPriceVnd)}</span></td>
            <td data-label={t('Trạng thái')}><span className={`status-badge ${item.status === 'HOAN_TAT' ? 'gov-badge-active' : ''}`}>{STATUS_LABEL[item.status] ?? item.status}</span></td>
            <td data-label={t('Tạo lúc')}><time dateTime={item.createdAt}>{dateTime(item.createdAt)}</time></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <nav className="gov-pagination" aria-label={t('Phân trang giao dịch')}>
        <span>{data ? t('{0} kết quả · Trang {1}/{2}', data.totalElements, page + 1, Math.max(1, data.totalPages)) : state.loading ? t('Đang tải phân trang…') : t('Không có dữ liệu phân trang.')}</span>
        <div className="gov-actions">
          <button type="button" className="button" disabled={state.loading || page === 0} onClick={() => setPage(page - 1)}>{t('Trước')}</button>
          <button type="button" className="button" disabled={state.loading || (data ? page + 1 >= data.totalPages : true)} onClick={() => setPage(page + 1)}>{t('Sau')}</button>
        </div>
      </nav>
    </section>
  </section>;
}
