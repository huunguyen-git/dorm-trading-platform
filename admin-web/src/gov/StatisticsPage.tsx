import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api as request } from '../api/client';
import { errorMessage, listPath, LoadState, Pagination, usePage } from './shared';
import {
  statisticsApi,
  type CategoryLocationResponse,
  type LowReputationUser,
  type SemesterOption,
  type TopSubjectsResponse,
  type ZeroPriceResponse,
} from './types';

function useData<T>(path: string, tick: number) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    void request<T>(path, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ data, loading: false }); },
      (err: unknown) => { if (!controller.signal.aborted) setState({ error: errorMessage(err), loading: false }); },
    );
    return () => controller.abort();
  }, [path, tick]);
  return state;
}

type MonthlyDisputes = {
  month: string;
  totals: { opened: number; closed: number; completed: number; cancelled: number; meanHours: number };
  cases: { orderId: string; buyer: string; seller: string; openedAt: string; closedAt: string | null; outcome: string }[];
  hasNext: boolean;
};

const disputeDate = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
const outcomeLabels: Record<string, string> = { HOAN_TAT: 'Hoàn tất', HUY: 'Đã hủy', CHO_XU_LY: 'Đang xử lý' };

function MonthlyDisputesPanel({ tick, reload }: { tick: number; reload: () => void }) {
  const [month, setMonth] = useState('');
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ page: String(page) });
  if (month) query.set('month', month);
  const report = useData<MonthlyDisputes>(`${statisticsApi}/monthly-disputes?${query}`, tick);
  const data = report.data;
  return <section className="gov-card" id="monthly-disputes" aria-labelledby="stats-monthly-disputes">
    <header className="gov-section-heading">
      <h2 id="stats-monthly-disputes">Tranh chấp theo tháng</h2>
    </header>
    <div className="gov-toolbar">
      <label htmlFor="stats-dispute-month">
        Tháng báo cáo
        <input id="stats-dispute-month" type="month" value={month || data?.month || ''}
          onChange={(event) => { setMonth(event.target.value); setPage(0); }} />
      </label>
    </div>
    <LoadState {...report} empty={false} emptyText="" reload={reload} />
    {data?.totals && <>
      <div className="stat-grid">
        <div className="account-card">
          <strong>{data.totals.opened}</strong>
          <p>Mở trong tháng</p>
        </div>
        <div className="account-card">
          <strong>{data.totals.closed}</strong>
          <p>Kết thúc trong tháng ({data.totals.completed} hoàn tất, {data.totals.cancelled} hủy)</p>
        </div>
        <div className="account-card">
          <strong>{data.totals.closed > 0 ? `${data.totals.meanHours.toLocaleString('vi-VN')} giờ` : '—'}</strong>
          <p>Thời gian xử lý trung bình</p>
        </div>
      </div>
      {data.cases.length === 0 ? <p className="gov-empty">Không có hồ sơ mở hoặc kết thúc trong tháng này.</p> :
        <div className="gov-table-wrap">
          <table className="gov-table">
            <caption className="gov-sr-only">Hồ sơ tranh chấp theo tháng</caption>
            <thead>
              <tr>
                <th scope="col">Giao dịch</th>
                <th scope="col">Người mua</th>
                <th scope="col">Người bán</th>
                <th scope="col">Mở lúc</th>
                <th scope="col">Kết thúc lúc</th>
                <th scope="col">Kết quả hiện tại</th>
              </tr>
            </thead>
            <tbody>
              {data.cases.map((item) => (
                <tr key={item.orderId}>
                  <td data-label="Giao dịch"><Link to={`/disputes/${item.orderId}`}>{item.orderId.slice(0, 8)}</Link></td>
                  <td data-label="Người mua">{item.buyer}</td>
                  <td data-label="Người bán">{item.seller}</td>
                  <td data-label="Mở lúc">{disputeDate.format(new Date(item.openedAt))}</td>
                  <td data-label="Kết thúc lúc">{item.closedAt ? disputeDate.format(new Date(item.closedAt)) : '—'}</td>
                  <td data-label="Kết quả hiện tại">{outcomeLabels[item.outcome] ?? item.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
    </>}
    <nav className="gov-pagination" aria-label="Phân trang hồ sơ tranh chấp theo tháng">
      <span>Trang {page + 1}</span>
      <div className="gov-actions">
        <button className="button" type="button" disabled={page === 0 || report.loading} onClick={() => setPage(page - 1)}>Trang trước</button>
        <button className="button" type="button" disabled={!data?.hasNext || report.loading} onClick={() => setPage(page + 1)}>Trang sau</button>
      </div>
    </nav>
  </section>;
}

export default function StatisticsPage() {
  const [semesters, setSemesters] = useState<SemesterOption[]>([]);
  const [semester, setSemester] = useState('');
  const [maxScore, setMaxScore] = useState(60);
  const [minDisputes, setMinDisputes] = useState(1);
  const [userPage, setUserPage] = useState(0);
  const [tick, setTick] = useState(0);
  const { hash } = useLocation();

  useEffect(() => {
    if (hash === '#monthly-disputes') document.getElementById('monthly-disputes')?.scrollIntoView?.();
  }, [hash]);

  useEffect(() => {
    const controller = new AbortController();
    request<SemesterOption[]>(`${statisticsApi}/semesters`, { signal: controller.signal })
      .then((list) => {
        setSemesters(list);
        if (list.length > 0) {
          setSemester((prev) => prev || list[0].code);
        }
      })
      .catch(() => {
        // Fallback to backend default current semester if semesters lookup fails.
      });
    return () => controller.abort();
  }, []);

  const periodQuery = semester ? `semester=${encodeURIComponent(semester)}` : '';
  const topSubjects = useData<TopSubjectsResponse>(
    `${statisticsApi}/top-subjects${periodQuery ? `?${periodQuery}&limit=10` : '?limit=10'}`,
    tick,
  );
  const categoryLocation = useData<CategoryLocationResponse>(
    `${statisticsApi}/category-location${periodQuery ? `?${periodQuery}` : ''}`,
    tick,
  );
  const zeroPrice = useData<ZeroPriceResponse>(
    `${statisticsApi}/zero-price${periodQuery ? `?${periodQuery}` : ''}`,
    tick,
  );
  const lowRep = usePage<LowReputationUser>(
    listPath('statistics/low-reputation-disputes', userPage, {
      maxScore: String(maxScore),
      minDisputes: String(minDisputes),
    }),
    tick,
  );

  useEffect(() => {
    setUserPage(0);
  }, [maxScore, minDisputes]);

  return (
    <section className="page-content gov-page">
      <header className="page-heading">
        <h1>Thống kê hệ thống</h1>
      </header>

      <section className="gov-card">
        <div className="gov-toolbar">
          <label htmlFor="stats-semester">
            Học kỳ
            <select
              id="stats-semester"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
            >
              {semesters.length === 0 ? (
                <option value="">Học kỳ hiện tại</option>
              ) : (
                semesters.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))
              )}
            </select>
          </label>

          <button type="button" className="button" onClick={() => setTick((t) => t + 1)}>
            Làm mới
          </button>
        </div>

        {/* FR-18: Tỷ trọng 0đ */}
        <section aria-labelledby="stats-zero-price">
          <header className="gov-section-heading">
            <h2 id="stats-zero-price">Tỷ trọng tài liệu 0đ / tặng miễn phí</h2>
          </header>
          <LoadState
            loading={zeroPrice.loading}
            error={zeroPrice.error}
            empty={false}
            emptyText=""
            reload={() => setTick((t) => t + 1)}
          />
          {zeroPrice.data && (
            <div className="stat-grid">
              <div className="account-card">
                <strong>{zeroPrice.data.zeroPricePercentage.toFixed(2)}%</strong>
                <p>
                  {zeroPrice.data.zeroPriceCount} / {zeroPrice.data.totalCompleted} giao dịch hoàn tất là 0đ
                </p>
              </div>
              <div className="account-card">
                <strong>{zeroPrice.data.paidCount}</strong>
                <p>Giao dịch có thu phí trong kỳ</p>
              </div>
              <div className="account-card">
                <strong>
                  {zeroPrice.data.zeroPriceActiveListings} / {zeroPrice.data.totalActiveListings}
                </strong>
                <p>Tin đăng đang bán có giá 0đ</p>
              </div>
            </div>
          )}
        </section>
      </section>

      {/* FR-15: Top môn học */}
      <section className="gov-card" aria-labelledby="stats-top-subjects">
        <header className="gov-section-heading">
          <h2 id="stats-top-subjects">Top môn học theo học kỳ</h2>
        </header>
        <LoadState
          loading={topSubjects.loading}
          error={topSubjects.error}
          empty={false}
          emptyText=""
          reload={() => setTick((t) => t + 1)}
        />
        {topSubjects.data && (
          <>
            {!topSubjects.data.searchTrackingActive && (
              <p className="notice">Chưa thu thập lượt tìm kiếm cho học kỳ này.</p>
            )}
            {topSubjects.data.searchTrackingActive && topSubjects.data.searchTrackingSince &&
              topSubjects.data.searchTrackingSince > topSubjects.data.period.from && (
                <p className="notice">Có dữ liệu tìm kiếm từ {disputeDate.format(new Date(topSubjects.data.searchTrackingSince))}.</p>
              )}
            {topSubjects.data.items.length === 0 ? (
              <p className="gov-empty">Chưa có dữ liệu môn học trong kỳ này.</p>
            ) : (
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">Top môn học theo học kỳ</caption>
                  <thead>
                    <tr>
                      <th scope="col">Mã môn</th>
                      <th scope="col">Tên môn học</th>
                      <th scope="col">Giao dịch hoàn tất</th>
                      <th scope="col">Tin đang bán</th>
                      <th scope="col">Lượt tìm kiếm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSubjects.data.items.map((item) => (
                      <tr key={`${item.subjectCode}-${item.subjectName}`}>
                        <td data-label="Mã môn">{item.subjectCode}</td>
                        <td data-label="Tên môn học">{item.subjectName}</td>
                        <td data-label="Giao dịch hoàn tất">{item.exchangedCount}</td>
                        <td data-label="Tin đang bán">{item.activeListingCount}</td>
                        <td data-label="Lượt tìm kiếm">{topSubjects.data?.searchTrackingActive ? item.searchCount : 'Chưa thu thập'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {/* FR-17: Tỷ trọng theo danh mục & khu vực */}
      <section className="gov-card" aria-labelledby="stats-category-location">
        <header className="gov-section-heading">
          <h2 id="stats-category-location">Tỷ trọng giao dịch theo danh mục và khu vực ĐHQG-HCM</h2>
        </header>
        <LoadState
          loading={categoryLocation.loading}
          error={categoryLocation.error}
          empty={false}
          emptyText=""
          reload={() => setTick((t) => t + 1)}
        />
        {categoryLocation.data && (
          <div className="account-grid">
            <div>
              <h3>Theo danh mục ({categoryLocation.data.totalCompleted} giao dịch)</h3>
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">Tỷ trọng giao dịch theo danh mục</caption>
                  <thead>
                    <tr>
                      <th scope="col">Danh mục</th>
                      <th scope="col">Số lượng</th>
                      <th scope="col">Tỷ trọng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryLocation.data.byCategory.map((row) => (
                      <tr key={row.code}>
                        <td data-label="Danh mục">{row.name}</td>
                        <td data-label="Số lượng">{row.count}</td>
                        <td data-label="Tỷ trọng">{row.percentage.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3>Theo khu vực ĐHQG-HCM</h3>
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">Tỷ trọng giao dịch theo khu vực</caption>
                  <thead>
                    <tr>
                      <th scope="col">Khu vực</th>
                      <th scope="col">Số lượng</th>
                      <th scope="col">Tỷ trọng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryLocation.data.byLocation.map((row) => (
                      <tr key={row.code}>
                        <td data-label="Khu vực">{row.name}</td>
                        <td data-label="Số lượng">{row.count}</td>
                        <td data-label="Tỷ trọng">{row.percentage.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* FR-16: Người dùng uy tín thấp & tranh chấp */}
      <section className="gov-card" aria-labelledby="stats-low-reputation">
        <header className="gov-section-heading">
          <h2 id="stats-low-reputation">Người dùng điểm uy tín thấp hoặc nhiều tranh chấp</h2>
        </header>
        <div className="gov-toolbar">
          <label htmlFor="stats-max-score">
            Điểm uy tín tối đa
            <input
              id="stats-max-score"
              type="number"
              min={0}
              max={100}
              value={maxScore}
              onChange={(e) => setMaxScore(Number(e.target.value) || 0)}
            />
          </label>
          <label htmlFor="stats-min-disputes">
            Số tranh chấp tối thiểu
            <input
              id="stats-min-disputes"
              type="number"
              min={0}
              max={100}
              value={minDisputes}
              onChange={(e) => setMinDisputes(Number(e.target.value) || 0)}
            />
          </label>
        </div>

        <LoadState
          loading={lowRep.loading}
          error={lowRep.error}
          empty={!lowRep.loading && !lowRep.error && (!lowRep.data || lowRep.data.items.length === 0)}
          emptyText="Không có người dùng nào vượt ngưỡng cảnh báo."
          reload={() => setTick((t) => t + 1)}
        />
        {lowRep.data && lowRep.data.items.length > 0 && (
          <>
            <div className="gov-table-wrap">
              <table className="gov-table">
                <caption className="gov-sr-only">Người dùng điểm uy tín thấp hoặc nhiều tranh chấp</caption>
                <thead>
                  <tr>
                    <th scope="col">Thành viên</th>
                    <th scope="col">MSSV</th>
                    <th scope="col">Điểm uy tín</th>
                    <th scope="col">Tranh chấp</th>
                    <th scope="col">Vi phạm</th>
                    <th scope="col">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {lowRep.data.items.map((u) => (
                    <tr key={u.userId}>
                      <td data-label="Thành viên"><strong>{u.fullName}</strong></td>
                      <td data-label="MSSV">{u.studentId}</td>
                      <td data-label="Điểm uy tín"><span className="gov-points">{u.reputationScore}</span></td>
                      <td data-label="Tranh chấp">{u.disputeCount}</td>
                      <td data-label="Vi phạm">{u.violationCount}</td>
                      <td data-label="Trạng thái">{u.accountStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={userPage}
              data={lowRep.data}
              loading={lowRep.loading}
              onPage={setUserPage}
              label="Phân trang người dùng uy tín thấp"
            />
          </>
        )}
      </section>
      <MonthlyDisputesPanel tick={tick} reload={() => setTick((value) => value + 1)} />
    </section>
  );
}
