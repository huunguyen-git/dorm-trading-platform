import { locale, systemText, translate, useTranslation } from '../i18n';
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

const disputeDate = (language: string) => new Intl.DateTimeFormat(language, {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
const outcomeLabels: Record<string, string> = { get HOAN_TAT() { return translate('Hoàn tất'); }, get HUY() { return translate('Đã hủy'); }, get CHO_XU_LY() { return translate('Đang xử lý'); } };

function MonthlyDisputesPanel({ tick, reload }: { tick: number; reload: () => void }) {
  const t = useTranslation();
  const [month, setMonth] = useState('');
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ page: String(page) });
  if (month) query.set('month', month);
  const report = useData<MonthlyDisputes>(`${statisticsApi}/monthly-disputes?${query}`, tick);
  const data = report.data;
  return <section className="gov-card" id="monthly-disputes" aria-labelledby="stats-monthly-disputes">
    <header className="gov-section-heading">
      <h2 id="stats-monthly-disputes">{t('Tranh chấp theo tháng')}</h2>
    </header>
    <div className="gov-toolbar">
      <label htmlFor="stats-dispute-month">
        {t('Tháng báo cáo')}
        <input id="stats-dispute-month" type="month" value={month || data?.month || ''}
          onChange={(event) => { setMonth(event.target.value); setPage(0); }} />
      </label>
    </div>
    <LoadState {...report} empty={false} emptyText="" reload={reload} />
    {data?.totals && <>
      <div className="stat-grid">
        <div className="account-card">
          <strong>{data.totals.opened}</strong>
          <p>{t('Mở trong tháng')}</p>
        </div>
        <div className="account-card">
          <strong>{data.totals.closed}</strong>
          <p>{t('Kết thúc trong tháng (')}{data.totals.completed} {t('hoàn tất,')} {data.totals.cancelled} {t('hủy)')}</p>
        </div>
        <div className="account-card">
          <strong>{data.totals.closed > 0 ? t('{0} giờ', data.totals.meanHours.toLocaleString(locale())) : '—'}</strong>
          <p>{t('Thời gian xử lý trung bình')}</p>
        </div>
      </div>
      {data.cases.length === 0 ? <p className="gov-empty">{t('Không có hồ sơ mở hoặc kết thúc trong tháng này.')}</p> :
        <div className="gov-table-wrap">
          <table className="gov-table">
            <caption className="gov-sr-only">{t('Hồ sơ tranh chấp theo tháng')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Giao dịch')}</th>
                <th scope="col">{t('Người mua')}</th>
                <th scope="col">{t('Người bán')}</th>
                <th scope="col">{t('Mở lúc')}</th>
                <th scope="col">{t('Kết thúc lúc')}</th>
                <th scope="col">{t('Kết quả hiện tại')}</th>
              </tr>
            </thead>
            <tbody>
              {data.cases.map((item) => (
                <tr key={item.orderId}>
                  <td data-label={t('Giao dịch')}><Link to={`/disputes/${item.orderId}`}>{item.orderId.slice(0, 8)}</Link></td>
                  <td data-label={t('Người mua')}>{item.buyer}</td>
                  <td data-label={t('Người bán')}>{item.seller}</td>
                  <td data-label={t('Mở lúc')}>{disputeDate(locale()).format(new Date(item.openedAt))}</td>
                  <td data-label={t('Kết thúc lúc')}>{item.closedAt ? disputeDate(locale()).format(new Date(item.closedAt)) : '—'}</td>
                  <td data-label={t('Kết quả hiện tại')}>{outcomeLabels[item.outcome] ?? item.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
    </>}
    <nav className="gov-pagination" aria-label={t('Phân trang hồ sơ tranh chấp theo tháng')}>
      <span>{t('Trang')} {page + 1}</span>
      <div className="gov-actions">
        <button className="button" type="button" disabled={page === 0 || report.loading} onClick={() => setPage(page - 1)}>{t('Trang trước')}</button>
        <button className="button" type="button" disabled={!data?.hasNext || report.loading} onClick={() => setPage(page + 1)}>{t('Trang sau')}</button>
      </div>
    </nav>
  </section>;
}

export default function StatisticsPage() {
  const t = useTranslation();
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
        <h1>{t('Thống kê hệ thống')}</h1>
      </header>

      <section className="gov-card">
        <div className="gov-toolbar">
          <label htmlFor="stats-semester">
            {t('Học kỳ')}
            <select
              id="stats-semester"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
            >
              {semesters.length === 0 ? (
                <option value="">{t('Học kỳ hiện tại')}</option>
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
            {t('Làm mới')}
          </button>
        </div>

        {/* FR-18: Tỷ trọng 0đ */}
        <section aria-labelledby="stats-zero-price">
          <header className="gov-section-heading">
            <h2 id="stats-zero-price">{t('Tỷ trọng tài liệu 0đ / tặng miễn phí')}</h2>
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
                  {zeroPrice.data.zeroPriceCount} / {zeroPrice.data.totalCompleted} {t('giao dịch hoàn tất là 0đ')}
                </p>
              </div>
              <div className="account-card">
                <strong>{zeroPrice.data.paidCount}</strong>
                <p>{t('Giao dịch có thu phí trong kỳ')}</p>
              </div>
              <div className="account-card">
                <strong>
                  {zeroPrice.data.zeroPriceActiveListings} / {zeroPrice.data.totalActiveListings}
                </strong>
                <p>{t('Tin đăng đang bán có giá 0đ')}</p>
              </div>
            </div>
          )}
        </section>
      </section>

      {/* FR-15: Top môn học */}
      <section className="gov-card" aria-labelledby="stats-top-subjects">
        <header className="gov-section-heading">
          <h2 id="stats-top-subjects">{t('Top môn học theo học kỳ')}</h2>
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
              <p className="notice">{t('Chưa thu thập lượt tìm kiếm cho học kỳ này.')}</p>
            )}
            {topSubjects.data.searchTrackingActive && topSubjects.data.searchTrackingSince &&
              topSubjects.data.searchTrackingSince > topSubjects.data.period.from && (
                <p className="notice">{t('Có dữ liệu tìm kiếm từ')} {disputeDate(locale()).format(new Date(topSubjects.data.searchTrackingSince))}.</p>
              )}
            {topSubjects.data.items.length === 0 ? (
              <p className="gov-empty">{t('Chưa có dữ liệu môn học trong kỳ này.')}</p>
            ) : (
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">{t('Top môn học theo học kỳ')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('Mã môn')}</th>
                      <th scope="col">{t('Tên môn học')}</th>
                      <th scope="col">{t('Giao dịch hoàn tất')}</th>
                      <th scope="col">{t('Tin đang bán')}</th>
                      <th scope="col">{t('Lượt tìm kiếm')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSubjects.data.items.map((item) => (
                      <tr key={`${item.subjectCode}-${item.subjectName}`}>
                        <td data-label={t('Mã môn')}>{item.subjectCode}</td>
                        <td data-label={t('Tên môn học')}>{item.subjectName}</td>
                        <td data-label={t('Giao dịch hoàn tất')}>{item.exchangedCount}</td>
                        <td data-label={t('Tin đang bán')}>{item.activeListingCount}</td>
                        <td data-label={t('Lượt tìm kiếm')}>{topSubjects.data?.searchTrackingActive ? item.searchCount : t('Chưa thu thập')}</td>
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
          <h2 id="stats-category-location">{t('Tỷ trọng giao dịch theo danh mục và khu vực ĐHQG-HCM')}</h2>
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
              <h3>{t('Theo danh mục (')}{categoryLocation.data.totalCompleted} {t('giao dịch)')}</h3>
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">{t('Tỷ trọng giao dịch theo danh mục')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('Danh mục')}</th>
                      <th scope="col">{t('Số lượng')}</th>
                      <th scope="col">{t('Tỷ trọng')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryLocation.data.byCategory.map((row) => (
                      <tr key={row.code}>
                        <td data-label={t('Danh mục')}>{systemText(row.name)}</td>
                        <td data-label={t('Số lượng')}>{row.count}</td>
                        <td data-label={t('Tỷ trọng')}>{row.percentage.toFixed(2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3>{t('Theo khu vực ĐHQG-HCM')}</h3>
              <div className="gov-table-wrap">
                <table className="gov-table">
                  <caption className="gov-sr-only">{t('Tỷ trọng giao dịch theo khu vực')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('Khu vực')}</th>
                      <th scope="col">{t('Số lượng')}</th>
                      <th scope="col">{t('Tỷ trọng')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoryLocation.data.byLocation.map((row) => (
                      <tr key={row.code}>
                        <td data-label={t('Khu vực')}>{systemText(row.name)}</td>
                        <td data-label={t('Số lượng')}>{row.count}</td>
                        <td data-label={t('Tỷ trọng')}>{row.percentage.toFixed(2)}%</td>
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
          <h2 id="stats-low-reputation">{t('Người dùng điểm uy tín thấp hoặc nhiều tranh chấp')}</h2>
        </header>
        <div className="gov-toolbar">
          <label htmlFor="stats-max-score">
            {t('Điểm uy tín tối đa')}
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
            {t('Số tranh chấp tối thiểu')}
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
          emptyText={t('Không có người dùng nào vượt ngưỡng cảnh báo.')}
          reload={() => setTick((t) => t + 1)}
        />
        {lowRep.data && lowRep.data.items.length > 0 && (
          <>
            <div className="gov-table-wrap">
              <table className="gov-table">
                <caption className="gov-sr-only">{t('Người dùng điểm uy tín thấp hoặc nhiều tranh chấp')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('Thành viên')}</th>
                    <th scope="col">{t('MSSV')}</th>
                    <th scope="col">{t('Điểm uy tín')}</th>
                    <th scope="col">{t('Tranh chấp')}</th>
                    <th scope="col">{t('Vi phạm')}</th>
                    <th scope="col">{t('Trạng thái')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lowRep.data.items.map((u) => (
                    <tr key={u.userId}>
                      <td data-label={t('Thành viên')}><strong>{u.fullName}</strong></td>
                      <td data-label={t('MSSV')}>{u.studentId}</td>
                      <td data-label={t('Điểm uy tín')}><span className="gov-points">{u.reputationScore}</span></td>
                      <td data-label={t('Tranh chấp')}>{u.disputeCount}</td>
                      <td data-label={t('Vi phạm')}>{u.violationCount}</td>
                      <td data-label={t('Trạng thái')}>{u.accountStatus}</td>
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
              label={t('Phân trang người dùng uy tín thấp')}
            />
          </>
        )}
      </section>
      <MonthlyDisputesPanel tick={tick} reload={() => setTick((value) => value + 1)} />
    </section>
  );
}
