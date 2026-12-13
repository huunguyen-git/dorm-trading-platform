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
  profiles: 'Hồ sơ chờ duyệt',
  disputes: 'Tranh chấp đang xử lý',
  reviews: 'Đánh giá và khiếu nại',
  reports: 'Nhóm báo cáo vi phạm',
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
  return <section className="page-content">
    <header className="page-heading"><h1>Tổng quan vận hành</h1></header>
    <div className="toolbar">
      <div className="field">
        <label htmlFor="dashboard-zone">Khu vực thống kê</label>
        <select id="dashboard-zone" value={zone} onChange={(event) => setZone(event.target.value)}>
          <option value="">Toàn bộ khu vực</option>
          {zones.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </div>
      <button className="button" onClick={reload} disabled={state.loading}>Làm mới</button>
      {senior && <Link to="/statistics#monthly-disputes">Báo cáo tranh chấp theo tháng</Link>}
    </div>
    <LoadState {...state} empty={false} emptyText="" reload={reload} />
    {dashboard && <>
      <section className="panel stack">
        <h2>Hàng đợi cần xử lý</h2>
        <div className="account-grid">
          {dashboard.queues.map((queue) => QUEUES[queue.code] && (
            <Link className="account-card" key={queue.code} to={`/${queue.code}`}>
              <h3>{QUEUES[queue.code]}</h3>
              <strong>{queue.pending}</strong>
              {queue.overdue > 0 && <p className="error">{queue.overdue} quá hạn</p>}
            </Link>
          ))}
        </div>
      </section>
      <section className="panel stack">
        <h2>Hoạt động từ {dashboard.weekStart.split('-').reverse().join('/')}</h2>
        {dashboard.hasEvents ? <table className="data-table">
          <thead><tr><th>Hoạt động</th><th>Số lượt</th></tr></thead>
          <tbody>{STAGES.map(([type, title]) => <tr key={type}>
            <td>{title}</td><td>{stages.get(type)?.count ?? 0}</td>
          </tr>)}</tbody>
        </table> : <p className="notice">Chưa có sự kiện được ghi nhận trong kỳ.</p>}
        {searches && <p>
          {searches.zeroResults} lượt tìm không có kết quả.
          {' '}{searches.returnedCards} thẻ tin được trả về ở trang đầu.
        </p>}
      </section>
    </>}
  </section>;
}
