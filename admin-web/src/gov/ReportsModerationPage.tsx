import { useEffect, useState, type FormEvent } from 'react';
import { api as request, attachment } from '../api/client';
import { dateTime, Dialog, errorMessage, isConflict, LoadState, Pagination, usePage } from './shared';
import {
  pageSize,
  reportsApi,
  type ActivePenalty,
  type DuplicateCandidate,
  type ReportGroup,
  type ReportGroupDetail,
  type ResolveResult,
} from './types';

const TARGET_LABEL: Record<string, string> = {
  NGUOI_DUNG: 'Người dùng',
  TIN_DANG: 'Tin đăng',
};

const TARGET_STATUS_LABEL: Record<string, string> = {
  CONG_KHAI: 'Công khai',
  DANG_BAN: 'Đang bán',
  GIU_CHO: 'Giữ chỗ',
  AN: 'Đã ẩn',
  DA_RUT: 'Đã rút',
  HET_HAN: 'Hết hạn',
  KET_THUC: 'Kết thúc',
  NHAP: 'Nháp',
  CHO_DUYET: 'Chờ duyệt',
  HOAT_DONG: 'Đang hoạt động',
  BI_KHOA: 'Đang bị khóa',
  VO_HIEU_HOA: 'Vô hiệu hóa',
  CHO_KICH_HOAT: 'Chờ kích hoạt',
};

const CATEGORY_LABEL: Record<string, string> = {
  TIN_DANG_SAI_SU_THAT: 'Nội dung hoặc ảnh sai sự thật',
  TIN_DANG_CAM: 'Hàng cấm / không hợp lệ',
  TIN_DANG_GAY_HIEU_NHAM: 'Thông tin gây hiểu nhầm',
  TIN_DANG_SPAM: 'Tin trùng lặp / Spam',
  SPAM: 'Spam / lặp lại nhiều lần',
  LUA_DAO: 'Nghi ngờ lừa đảo',
  QUAY_ROI: 'Quấy rối / ngôn từ không phù hợp',
  VI_PHAM_KHAC: 'Vi phạm khác',
};

const targetStatusLabel = (code: string) => TARGET_STATUS_LABEL[code] ?? code;
const categoryLabel = (code: string) => CATEGORY_LABEL[code] ?? code;

const CONCLUSION_LABEL: Record<string, string> = {
  VI_PHAM: 'Vi phạm',
  KHONG_VI_PHAM: 'Không vi phạm',
  KHONG_HOP_LE: 'Không hợp lệ',
  TRUNG: 'Trùng',
};

const EVIDENCE_REF = /^(evidence|chat-log):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

type EvidencePreview = { type: 'image'; url: string } | {
  type: 'chat'; messages: { id: string; senderName: string; sentAt: string; content: string }[];
};

function ReportEvidencePreview({ kind, id }: { kind: string; id: string }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<EvidencePreview | null>(null);
  const [error, setError] = useState('');
  const isChat = kind === 'chat-log';
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let url: string | undefined;
    const path = `${reportsApi}/evidence/${id}`;
    async function load() {
      try {
        if (isChat) {
          const chat = await request<{ messages: Extract<EvidencePreview, { type: 'chat' }>['messages'] }>(path);
          if (!cancelled) setPreview({ type: 'chat', messages: chat.messages });
        } else {
          const blob = await attachment(path);
          if (cancelled) return;
          if (!blob || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)) {
            setError('Ảnh bằng chứng không còn khả dụng.');
            return;
          }
          url = URL.createObjectURL(blob);
          setPreview({ type: 'image', url });
        }
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, id, isChat]);

  return (
    <div className="report-evidence-item">
      <button type="button" className="button" aria-expanded={open} onClick={() => {
        setPreview(null);
        setError('');
        setOpen(!open);
      }}>
        {open ? 'Ẩn' : 'Xem'} {isChat ? 'nhật ký chat' : 'ảnh bằng chứng'}
      </button>
      {open && (error ? <p className="notice notice-error" role="alert">{error}</p> : !preview ? <p className="gov-muted" role="status">Đang tải bằng chứng…</p>
        : preview.type === 'image' ? <img className="report-evidence-img" src={preview.url} alt="Ảnh bằng chứng" />
          : <ul className="report-chat-log">{preview.messages.map((msg) => <li key={msg.id}>
            <strong>{msg.senderName}</strong> · <small className="gov-muted">{dateTime(msg.sentAt)}</small><p>{msg.content}</p>
          </li>)}</ul>)}
    </div>
  );
}

export default function ReportsModerationPage() {
  const [status, setStatus] = useState<'CHO_XU_LY' | 'DA_XU_LY'>('CHO_XU_LY');
  const [targetType, setTargetType] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [banner, setBanner] = useState('');
  const [selected, setSelected] = useState<ReportGroup | null>(null);
  const [detail, setDetail] = useState<ReportGroupDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [penalties, setPenalties] = useState<ActivePenalty[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[]>([]);
  const [conclusion, setConclusion] = useState<'VI_PHAM' | 'KHONG_VI_PHAM' | 'KHONG_HOP_LE' | 'TRUNG'>('VI_PHAM');
  const [penaltyId, setPenaltyId] = useState('');
  const [originalDecisionId, setOriginalDecisionId] = useState('');
  const [basis, setBasis] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const params = new URLSearchParams({
    status,
    page: String(page),
    size: String(pageSize),
  });
  if (targetType) params.set('targetType', targetType);
  if (q.trim()) params.set('q', q.trim());
  const state = usePage<ReportGroup>(`${reportsApi}/groups?${params.toString()}`, tick);

  useEffect(() => {
    setPage(0);
  }, [status, targetType, q]);

  async function openGroup(group: ReportGroup) {
    setSelected(group);
    setDetail(null);
    setDetailError('');
    setSubmitError('');
    setConclusion('VI_PHAM');
    setBasis('');
    setOriginalDecisionId('');
    setDetailLoading(true);
    try {
      const params = new URLSearchParams({
        targetType: group.targetType,
        targetId: group.targetId,
        category: group.category,
        status: group.status,
      });
      if (group.decisionId) params.set('decisionId', group.decisionId);
      const detailPromise = request<ReportGroupDetail>(`${reportsApi}/groups/detail?${params.toString()}`);
      if (group.status === 'CHO_XU_LY') {
        const [d, p, dup] = await Promise.all([
          detailPromise,
          request<ActivePenalty[]>(`${reportsApi}/penalties`),
          request<DuplicateCandidate[]>(`${reportsApi}/duplicate-candidates`),
        ]);
        setDetail(d);
        setPenalties(p);
        setPenaltyId(p[0]?.id ?? '');
        setDuplicates(dup);
        setOriginalDecisionId(dup[0]?.decisionId ?? '');
      } else {
        setDetail(await detailPromise);
      }
    } catch (e) {
      setDetailError(errorMessage(e));
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDialog() {
    if (submitting) return;
    setSelected(null);
    setDetail(null);
    setDetailError('');
    setSubmitError('');
  }

  async function handleResolve(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await request<ResolveResult>(`${reportsApi}/groups/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          targetType: selected.targetType,
          targetId: selected.targetId,
          category: selected.category,
          conclusion,
          penaltyId: conclusion === 'VI_PHAM' ? penaltyId : null,
          basis: basis.trim(),
          originalDecisionId: conclusion === 'TRUNG' ? originalDecisionId : null,
        }),
      });
      const notes = [`Đã xử lý ${result.updatedReportCount} báo cáo (${CONCLUSION_LABEL[result.conclusion] ?? result.conclusion}).`];
      if (result.penaltyApplied && result.scoreAfter !== null) {
        notes.push(`Điểm uy tín sau trừ: ${result.scoreAfter} (${result.accountStatusAfter ?? ''}).`);
      }
      if (result.listingHidden) {
        notes.push('Tin đăng vi phạm đã được ẩn.');
      }
      setBanner(notes.join(' '));
      setSelected(null);
      setDetail(null);
      setTick((t) => t + 1);
    } catch (err) {
      setSubmitError(errorMessage(err));
      if (isConflict(err)) {
        setTick((t) => t + 1);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="page-content gov-page">
      <header className="page-heading gov-page-heading">
        <div>
          <p className="eyebrow">KIỂM DUYỆT VI PHẠM</p>
          <h1>Kiểm duyệt báo cáo</h1>
          <p>Xem xét các nhóm báo cáo người dùng và tin đăng, kiểm tra bằng chứng và áp dụng mức phạt phù hợp.</p>
        </div>
        <button type="button" className="button" disabled={state.loading} onClick={() => setTick((t) => t + 1)}>
          Làm mới
        </button>
      </header>

      {banner && (
        <p className="notice notice-success" role="status">
          {banner}
        </p>
      )}

      <section className="gov-card" aria-label="Danh sách nhóm báo cáo">
        <div className="gov-toolbar">
          <label htmlFor="report-status">
            Trạng thái
            <select
              id="report-status"
              value={status}
              onChange={(e) => { setStatus(e.target.value as 'CHO_XU_LY' | 'DA_XU_LY'); setPage(0); }}
            >
              <option value="CHO_XU_LY">Chờ xử lý</option>
              <option value="DA_XU_LY">Đã xử lý</option>
            </select>
          </label>

          <label htmlFor="report-target-type">
            Đối tượng
            <select
              id="report-target-type"
              value={targetType}
              onChange={(e) => { setTargetType(e.target.value); setPage(0); }}
            >
              <option value="">Tất cả</option>
              <option value="TIN_DANG">Tin đăng</option>
              <option value="NGUOI_DUNG">Người dùng</option>
            </select>
          </label>

          <label className="gov-search" htmlFor="report-search">
            Tìm kiếm
            <input
              id="report-search"
              type="search"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(0); }}
              placeholder="Tên, MSSV, tiêu đề hoặc danh mục…"
            />
          </label>
        </div>

        <LoadState
          loading={state.loading}
          error={state.error}
          empty={!state.loading && !state.error && (!state.data || state.data.items.length === 0)}
          emptyText="Không có nhóm báo cáo nào phù hợp."
          reload={() => setTick((t) => t + 1)}
        />

        {state.data && state.data.items.length > 0 && (
          <>
            <div className="gov-table-wrap">
              <table className="gov-table">
                <caption className="gov-sr-only">Danh sách nhóm báo cáo vi phạm</caption>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '28%' }}>Đối tượng</th>
                    <th scope="col" style={{ width: '20%' }}>Danh mục vi phạm</th>
                    <th scope="col" style={{ width: '10%' }}>Số báo cáo</th>
                    <th scope="col" style={{ width: '16%' }}>Gần nhất</th>
                    <th scope="col" style={{ width: '12%' }}>Kết luận</th>
                    <th scope="col" style={{ width: '14%' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {state.data.items.map((group) => (
                    <tr key={`${group.targetType}-${group.targetId}-${group.category}-${group.status}-${group.decisionId ?? 'pending'}`}>
                      <td data-label="Đối tượng">
                        <strong className="gov-cell-line">{group.targetLabel}</strong>
                        <span className="gov-muted">
                          {TARGET_LABEL[group.targetType] ?? group.targetType} · {targetStatusLabel(group.targetStatus)}
                        </span>
                      </td>
                      <td data-label="Danh mục vi phạm">{categoryLabel(group.category)}</td>
                      <td data-label="Số báo cáo"><span className="gov-points">{group.reportCount}</span></td>
                      <td data-label="Gần nhất">{dateTime(group.latestReportAt)}</td>
                      <td data-label="Kết luận">
                        {group.decision ? (
                          <span className="status-badge">
                            {CONCLUSION_LABEL[group.decision.conclusion] ?? group.decision.conclusion}
                            {group.decision.penaltyName ? ` (${group.decision.penaltyName})` : ''}
                          </span>
                        ) : (
                          <span className="status-badge">Chờ xử lý</span>
                        )}
                      </td>
                      <td data-label="Thao tác">
                        <button type="button" className="button" onClick={() => void openGroup(group)}>
                          {group.status === 'CHO_XU_LY' ? 'Xem & xử lý' : 'Xem chi tiết'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              data={state.data}
              loading={state.loading}
              onPage={setPage}
              label="Phân trang nhóm báo cáo"
            />
          </>
        )}
      </section>

      {selected && (
        <Dialog
          title={`Nhóm báo cáo: ${selected.targetLabel}`}
          busy={submitting}
          onClose={closeDialog}
        >
          {detailLoading && (
            <p className="notice" role="status">
              Đang tải chi tiết báo cáo…
            </p>
          )}
          {detailError && (
            <p className="notice notice-error" role="alert">
              {detailError}
            </p>
          )}
          {detail && (
            <div className="report-stack">
              <dl className="gov-identity">
                <div>
                  <dt>Loại</dt>
                  <dd>{TARGET_LABEL[detail.targetType] ?? detail.targetType}</dd>
                </div>
                <div>
                  <dt>Danh mục</dt>
                  <dd>{categoryLabel(detail.category)}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>{targetStatusLabel(detail.targetStatus)}</dd>
                </div>
              </dl>

              <section className="report-stack" aria-label="Danh sách báo cáo trong nhóm">
                <h3 className="report-section-title">Danh sách báo cáo trong nhóm ({detail.reports.length})</h3>
                <ul className="report-items">
                  {detail.reports.map((item) => (
                    <li className="report-item-card" key={item.reportId}>
                      <div className="report-item-head">
                        <strong>
                          {item.reporterName} ({item.reporterStudentId})
                        </strong>
                        <time dateTime={item.createdAt}>{dateTime(item.createdAt)}</time>
                      </div>
                      <p className="report-item-desc">{item.description}</p>
                      {item.evidence.length > 0 && (
                        <div className="report-evidence-block">
                          <span className="report-evidence-label">Bằng chứng</span>
                          {item.evidence.map((reference, index) => {
                            const match = EVIDENCE_REF.exec(reference);
                            return match ? <ReportEvidencePreview key={reference} kind={match[1]} id={match[2]} />
                              : <div key={index}>{reference}</div>;
                          })}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              {detail.decision ? (
                <section className="report-decision-box">
                  <h3>Quyết định đã ghi nhận</h3>
                  <p>
                    <strong>Kết luận:</strong>{' '}
                    {CONCLUSION_LABEL[detail.decision.conclusion] ?? detail.decision.conclusion}
                  </p>
                  {detail.decision.penaltyName && (
                    <p>
                      <strong>Mức phạt:</strong> {detail.decision.penaltyName} (-
                      {detail.decision.penaltyPoints} điểm)
                    </p>
                  )}
                  <p>
                    <strong>Căn cứ:</strong> {detail.decision.basis}
                  </p>
                  <p className="gov-muted">
                    <strong>Người xử lý:</strong> {detail.decision.moderatorName} ·{' '}
                    {dateTime(detail.decision.decidedAt)}
                  </p>
                </section>
              ) : (
                <form className="gov-form report-section-divider" onSubmit={(e) => void handleResolve(e)}>
                  <h3 className="report-section-title">Ra quyết định xử lý nhóm</h3>
                  {submitError && (
                    <p className="notice notice-error" role="alert">
                      {submitError}
                    </p>
                  )}

                  <label htmlFor="resolve-conclusion">
                    Kết luận
                    <select
                      id="resolve-conclusion"
                      value={conclusion}
                      onChange={(e) =>
                        setConclusion(
                          e.target.value as 'VI_PHAM' | 'KHONG_VI_PHAM' | 'KHONG_HOP_LE' | 'TRUNG',
                        )
                      }
                    >
                      <option value="VI_PHAM">Vi phạm</option>
                      <option value="KHONG_VI_PHAM">Không vi phạm</option>
                      <option value="KHONG_HOP_LE">Không hợp lệ</option>
                      <option value="TRUNG">Trùng</option>
                    </select>
                  </label>

                  {conclusion === 'VI_PHAM' && (
                    <label htmlFor="resolve-penalty">
                      Mức phạt
                      <select
                        id="resolve-penalty"
                        value={penaltyId}
                        onChange={(e) => setPenaltyId(e.target.value)}
                        required
                      >
                        {penalties.length === 0 ? (
                          <option value="">Chưa có mức phạt đang áp dụng</option>
                        ) : (
                          penalties.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (-{p.points} điểm)
                            </option>
                          ))
                        )}
                      </select>
                    </label>
                  )}

                  {conclusion === 'TRUNG' && (
                    <label htmlFor="resolve-original">
                      Quyết định gốc
                      <select
                        id="resolve-original"
                        value={originalDecisionId}
                        onChange={(e) => setOriginalDecisionId(e.target.value)}
                        required
                      >
                        {duplicates.length === 0 ? (
                          <option value="">Chưa có quyết định gốc</option>
                        ) : (
                          duplicates.map((d) => (
                            <option key={d.decisionId} value={d.decisionId}>
                              {d.targetLabel} · {categoryLabel(d.category)} ({CONCLUSION_LABEL[d.conclusion] ?? d.conclusion})
                            </option>
                          ))
                        )}
                      </select>
                    </label>
                  )}

                  <label htmlFor="resolve-basis">
                    Căn cứ xử lý{conclusion === 'TRUNG' ? ' (tùy chọn)' : ''}
                    <textarea
                      id="resolve-basis"
                      rows={3}
                      maxLength={conclusion === 'VI_PHAM' ? 1000 : 2000}
                      value={basis}
                      onChange={(e) => setBasis(e.target.value)}
                      required={conclusion !== 'TRUNG'}
                      placeholder="Nhập căn cứ / lý do xử lý…"
                    />
                  </label>

                  <div className="gov-dialog-actions">
                    <button type="button" className="button" onClick={closeDialog} disabled={submitting}>
                      Đóng
                    </button>
                    <button type="submit" className="button button-primary" disabled={submitting}>
                      {submitting ? 'Đang lưu…' : 'Xác nhận quyết định'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </Dialog>
      )}
    </section>
  );
}
