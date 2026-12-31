import { systemText, translate, useTranslation } from '../i18n';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { errorMessage, LoadState } from '../gov/shared';

type Dashboard = {
  asOf: string;
  weekStart: string;
  hasEvents: boolean;
  queues: { code: string; pending: number; overdue: number }[];
  funnel: { type: string; count: number; results: number; returnedCards: number; zeroResults: number }[];
};
type Zone = { code: string; name: string };

const QUEUES: Record<string, string> = {
  get profiles() { return translate('Hồ sơ chờ duyệt'); },
  get disputes() { return translate('Tranh chấp đang xử lý'); },
  get reviews() { return translate('Đánh giá và khiếu nại'); },
  get reports() { return translate('Nhóm báo cáo vi phạm'); },
};
const STAGES = [
  ['DISCOVERY', 'Lượt khám phá'],
  ['SEARCH', 'Lượt tìm có bộ lọc'],
  ['LISTING_VIEW', 'Lượt xem chi tiết tin'],
  ['CONVERSATION_OPENED', 'Hội thoại mới'],
  ['RESERVATION_CREATED', 'Yêu cầu giữ chỗ'],
  ['RESERVATION_ACCEPTED', 'Giữ chỗ được chấp nhận'],
  ['DELIVERY_REPORTED', 'Lượt báo đã giao'],
  ['ORDER_COMPLETED', 'Giao dịch hoàn tất'],
  ['ORDER_CANCELLED', 'Giao dịch hủy'],
  ['LISTING_PUBLISHED', 'Tin đăng mới'],
];

export default function OperationsDashboard({ senior }: { senior: boolean }) {
  const t = useTranslation();
  const [zone, setZone] = useState('');
  const [zones, setZones] = useState<Zone[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<{ data?: Dashboard; error?: string; loading: boolean }>({ loading: true });
  const reload = () => setRefresh((version) => version + 1);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ items: Zone[] }>('/locations', { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted && Array.isArray(data?.items)) setZones(data.items);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    void api<Dashboard>(`/admin/dashboard${zone ? `?zone=${encodeURIComponent(zone)}` : ''}`, {
      signal: controller.signal,
    }).then((data) => {
      if (!controller.signal.aborted) setState({ data, loading: false });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ error: errorMessage(error), loading: false });
    });
    return () => controller.abort();
  }, [zone, refresh]);

  const dashboard = state.data;
  const stages = new Map(dashboard?.funnel.map((stage) => [stage.type, stage]));
  const searches = stages.get('SEARCH');
  return <section className="page-content gov-page">
    <header className="page-heading gov-page-heading">
      <div>
        <p className="eyebrow">{t('VẬN HÀNH')}</p>
        <h1>{t('Tổng quan vận hành')}</h1>
        <p>{t('Theo dõi hàng đợi cần xử lý và hoạt động trong tuần của hệ thống.')}</p>
      </div>
    </header>
    <section className="gov-card" aria-label={t('Bộ lọc tổng quan')}>
      <div className="gov-toolbar">
        <label htmlFor="dashboard-zone">
          {t('Khu vực thống kê')}
          <select id="dashboard-zone" value={zone} onChange={(event) => setZone(event.target.value)}>
            <option value="">{t('Toàn bộ khu vực')}</option>
            {zones.map((item) => <option key={item.code} value={item.code}>{systemText(item.name)}</option>)}
          </select>
        </label>
        <button type="button" className="button" onClick={reload} disabled={state.loading}>{t('Làm mới')}</button>
        {senior && <Link className="button" to="/statistics#monthly-disputes">{t('Báo cáo tranh chấp theo tháng')}</Link>}
      </div>
      <LoadState {...state} empty={false} emptyText="" reload={reload} />
    </section>
    {dashboard && <>
      <section className="gov-card" aria-labelledby="dashboard-queues">
        <header className="gov-section-heading">
          <h2 id="dashboard-queues">{t('Hàng đợi cần xử lý')}</h2>
        </header>
        <div className="gov-queue-grid">
          {dashboard.queues.map((queue) => QUEUES[queue.code] && (
            <Link className="account-card" key={queue.code} to={`/${queue.code}`}>
              <h3>{QUEUES[queue.code]}</h3>
              <strong>{queue.pending}</strong>
              {queue.overdue > 0 && <p className="error">{queue.overdue} {t('quá hạn')}</p>}
            </Link>
          ))}
        </div>
      </section>
      <section className="gov-card" aria-labelledby="dashboard-activity">
        <header className="gov-section-heading">
          <h2 id="dashboard-activity">{t('Hoạt động từ')} {dashboard.weekStart.split('-').reverse().join('/')}</h2>
        </header>
        {!dashboard.hasEvents && <p className="gov-muted">{t('Chưa có sự kiện được ghi nhận trong kỳ.')}</p>}
        <div className="gov-table-wrap">
          <table className="gov-table">
            <caption className="gov-sr-only">{t('Hoạt động theo tuần')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Hoạt động')}</th>
                <th scope="col" style={{ width: 120 }}>{t('Số lượt')}</th>
              </tr>
            </thead>
            <tbody>
              {STAGES.map(([type, title]) => (
                <tr key={type}>
                  <td data-label={t('Hoạt động')}>{systemText(title)}</td>
                  <td data-label={t('Số lượt')}><span className="gov-points">{stages.get(type)?.count ?? 0}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {searches && <p className="gov-muted">
          {searches.zeroResults} {t('lượt tìm không có kết quả.')}
          {' '}{searches.returnedCards} {t('thẻ tin được trả về ở trang đầu.')}
        </p>}
      </section>
    </>}
  </section>;
}
