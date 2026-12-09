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
    <div>
      <button type="button" aria-expanded={open} onClick={() => {
        setPreview(null);
        setError('');
        setOpen(!open);
      }}>
        {open ? 'Ẩn' : 'Xem'} {isChat ? 'nhật ký chat' : 'ảnh bằng chứng'}
      </button>
      {open && (error ? <p role="alert">{error}</p> : !preview ? <p role="status">Đang tải bằng chứng…</p>
        : preview.type === 'image' ? <img src={preview.url} alt="Ảnh bằng chứng" style={{ maxWidth: '100%' }} />
          : <ul>{preview.messages.map((msg) => <li key={msg.id}>
            <strong>{msg.senderName}</strong> · <small>{dateTime(msg.sentAt)}</small><p>{msg.content}</p>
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

  const emptyText = [
    'Không có nhóm báo cáo nào phù hợp bộ lọc hiện tại.',
    'Nhóm mà bạn là người báo cáo, người bị báo cáo hoặc chủ tin đăng không hiển thị ở đây để tránh xung đột lợi ích.',
  ].join(' ');

  return (
    <section className="page-content gov-page">
      <header className="page-heading">
        <h1>Kiểm duyệt báo cáo</h1>
      </header>

      {banner && (
        <p className="notice notice-success" role="status">
          {banner}
        </p>
      )}

      <section className="gov-card" aria-label="Hàng chờ nhóm báo cáo">
        <div className="gov-toolbar">
          <label htmlFor="report-status">
            Trạng thái
            <select
              id="report-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'CHO_XU_LY' | 'DA_XU_LY')}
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
              onChange={(e) => setTargetType(e.target.value)}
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
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tên, MSSV, tiêu đề hoặc danh mục"
            />
          </label>

          <button type="button" className="button" disabled={state.loading} onClick={() => setTick((t) => t + 1)}>
            Tải lại
          </button>
        </div>

        <LoadState
          loading={state.loading}
          error={state.error}
          empty={!state.loading && !state.error && (!state.data || state.data.items.length === 0)}
          emptyText={emptyText}
          reload={() => setTick((t) => t + 1)}
        />

        {state.data && state.data.items.length > 0 && (
          <div className="gov-table-wrap">
            <table className="gov-table">
              <caption className="gov-sr-only">Danh sách nhóm báo cáo</caption>
              <thead>
                <tr>
                  <th scope="col">Đối tượng</th>
                  <th scope="col">Danh mục vi phạm</th>
                  <th scope="col">Số báo cáo</th>
                  <th scope="col">Gần nhất</th>
                  <th scope="col">Kết luận</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {state.data.items.map((group) => (
                  <tr key={`${group.targetType}-${group.targetId}-${group.category}-${group.status}-${group.decisionId ?? 'pending'}`}>
                    <td data-label="Đối tượng">
                      <strong>{group.targetLabel}</strong>
                      <span className="gov-cell-line gov-muted">
                        {TARGET_LABEL[group.targetType] ?? group.targetType} · {group.targetStatus}
                      </span>
                    </td>
                    <td data-label="Danh mục vi phạm">{group.category}</td>
                    <td data-label="Số báo cáo">{group.reportCount}</td>
                    <td data-label="Gần nhất">
                      <time dateTime={group.latestReportAt}>{dateTime(group.latestReportAt)}</time>
                    </td>
                    <td data-label="Kết luận">
                      {group.decision
                        ? `${CONCLUSION_LABEL[group.decision.conclusion] ?? group.decision.conclusion}${
                            group.decision.penaltyName ? ` (${group.decision.penaltyName})` : ''
                          }`
                        : 'Chờ xử lý'}
                    </td>
                    <td data-label="Thao tác">
                      <div className="gov-row-actions">
                        <button type="button" className="button" onClick={() => void openGroup(group)}>
                          {group.status === 'CHO_XU_LY' ? 'Xem & xử lý' : 'Xem chi tiết'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          page={page}
          data={state.data}
          loading={state.loading}
          onPage={setPage}
          label="Phân trang nhóm báo cáo"
        />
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
            <div className="gov-form">
              <dl className="gov-identity">
                <div>
                  <dt>Loại</dt>
                  <dd>{TARGET_LABEL[detail.targetType] ?? detail.targetType}</dd>
                </div>
                <div>
                  <dt>Danh mục</dt>
                  <dd>{detail.category}</dd>
                </div>
                <div>
                  <dt>Trạng thái</dt>
                  <dd>{detail.targetStatus}</dd>
                </div>
              </dl>

              <div>
                <h3>Danh sách báo cáo trong nhóm ({detail.reports.length})</h3>
                <div className="gov-table-wrap">
                  <table className="gov-table">
                    <caption className="gov-sr-only">Báo cáo thuộc nhóm đang xử lý</caption>
                    <thead>
                      <tr>
                        <th scope="col">Người báo cáo</th>
                        <th scope="col">Thời điểm</th>
                        <th scope="col">Nội dung</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.reports.map((item) => (
                        <tr key={item.reportId}>
                          <td data-label="Người báo cáo">
                            <strong>{item.reporterName}</strong>
                            <span className="gov-cell-line gov-muted">{item.reporterStudentId}</span>
                          </td>
                          <td data-label="Thời điểm">
                            <time dateTime={item.createdAt}>{dateTime(item.createdAt)}</time>
                          </td>
                          <td data-label="Nội dung">
                            <span className="gov-description">{item.description}</span>
                            {item.evidence.length > 0 && (
                              <div className="gov-evidence">
                                <span className="gov-cell-line gov-muted">Bằng chứng</span>
                                {item.evidence.map((reference, index) => {
                                  const match = EVIDENCE_REF.exec(reference);
                                  return match
                                    ? <ReportEvidencePreview key={reference} kind={match[1]} id={match[2]} />
                                    : <div key={index}>{reference}</div>;
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {detail.decision ? (
                <section className="gov-card" aria-label="Quyết định đã ghi nhận">
                  <h3>Quyết định đã ghi nhận</h3>
                  <dl className="gov-identity">
                    <div>
                      <dt>Kết luận</dt>
                      <dd>{CONCLUSION_LABEL[detail.decision.conclusion] ?? detail.decision.conclusion}</dd>
                    </div>
                    {detail.decision.penaltyName && (
                      <div>
                        <dt>Mức phạt</dt>
                        <dd>
                          {detail.decision.penaltyName} (-{detail.decision.penaltyPoints} điểm)
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Căn cứ</dt>
                      <dd>{detail.decision.basis}</dd>
                    </div>
                    <div>
                      <dt>Người xử lý</dt>
                      <dd>
                        {detail.decision.moderatorName} · {dateTime(detail.decision.decidedAt)}
                      </dd>
                    </div>
                  </dl>
                </section>
              ) : (
                <form className="gov-form" onSubmit={(e) => void handleResolve(e)}>
                  <h3>Ra quyết định xử lý nhóm</h3>
                  {submitError && (
                    <p className="notice notice-error" role="alert">
                      {submitError}
                    </p>
                  )}

                  <label htmlFor="resolve-conclusion">
                    Kết luận <span className="gov-required">Bắt buộc</span>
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
                      Mức phạt <span className="gov-required">Bắt buộc</span>
                      <select
                        id="resolve-penalty"
                        value={penaltyId}
                        onChange={(e) => setPenaltyId(e.target.value)}
                        required
                      >
                        {penalties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (-{p.points} điểm)
                          </option>
                        ))}
                      </select>
                      <span className="gov-field-help">
                        Chọn đúng mức phạt đã được Quản trị viên cấp cao phê duyệt.
                      </span>
                    </label>
                  )}

                  {conclusion === 'TRUNG' && (
                    <label htmlFor="resolve-original">
                      Quyết định gốc <span className="gov-required">Bắt buộc</span>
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
                              {d.targetLabel} · {d.category} ({CONCLUSION_LABEL[d.conclusion] ?? d.conclusion})
                            </option>
                          ))
                        )}
                      </select>
                    </label>
                  )}

                  <label htmlFor="resolve-basis">
                    Căn cứ xử lý
                    {conclusion === 'TRUNG' ? (
                      <span className="gov-required">Tùy chọn</span>
                    ) : (
                      <span className="gov-required">Bắt buộc</span>
                    )}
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
