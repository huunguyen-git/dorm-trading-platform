import { translate, useTranslation } from '../i18n';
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
  get NGUOI_DUNG() { return translate('Người dùng'); },
  get TIN_DANG() { return translate('Tin đăng'); },
};

const CONCLUSION_LABEL: Record<string, string> = {
  get VI_PHAM() { return translate('Vi phạm'); },
  get KHONG_VI_PHAM() { return translate('Không vi phạm'); },
  get KHONG_HOP_LE() { return translate('Không hợp lệ'); },
  get TRUNG() { return translate('Trùng'); },
};

const EVIDENCE_REF = /^(evidence|chat-log):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

type EvidencePreview = { type: 'image'; url: string } | {
  type: 'chat'; messages: { id: string; senderName: string; sentAt: string; content: string }[];
};

function ReportEvidencePreview({ kind, id }: { kind: string; id: string }) {
  const t = useTranslation();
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
            setError(t('Ảnh bằng chứng không còn khả dụng.'));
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
        {open ? t('Ẩn') : 'Xem'} {isChat ? t('nhật ký chat') : t('ảnh bằng chứng')}
      </button>
      {open && (error ? <p role="alert">{error}</p> : !preview ? <p role="status">{t('Đang tải bằng chứng…')}</p>
        : preview.type === 'image' ? <img src={preview.url} alt={t('Ảnh bằng chứng')} style={{ maxWidth: '100%' }} />
          : <ul>{preview.messages.map((msg) => <li key={msg.id}>
            <strong>{msg.senderName}</strong> · <small>{dateTime(msg.sentAt)}</small><p>{msg.content}</p>
          </li>)}</ul>)}
    </div>
  );
}

export default function ReportsModerationPage() {
  const t = useTranslation();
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
      const notes = [t('Đã xử lý {0} báo cáo ({1}).', result.updatedReportCount, CONCLUSION_LABEL[result.conclusion] ?? result.conclusion)];
      if (result.penaltyApplied && result.scoreAfter !== null) {
        notes.push(t('Điểm uy tín sau trừ: {0} ({1}).', result.scoreAfter, result.accountStatusAfter ?? ''));
      }
      if (result.listingHidden) {
        notes.push(t('Tin đăng vi phạm đã được ẩn.'));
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
    <section className="page-content">
      <header className="page-heading">
        <h1>{t('Kiểm duyệt báo cáo')}</h1>
      </header>

      {banner && (
        <p className="notice" role="status">
          {banner}
        </p>
      )}

      <div className="toolbar">
        <div className="field">
          <label htmlFor="report-status">{t('Trạng thái')}</label>
          <select
            id="report-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'CHO_XU_LY' | 'DA_XU_LY')}
          >
            <option value="CHO_XU_LY">{t('Chờ xử lý')}</option>
            <option value="DA_XU_LY">{t('Đã xử lý')}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="report-target-type">{t('Đối tượng')}</label>
          <select
            id="report-target-type"
            value={targetType}
            onChange={(e) => setTargetType(e.target.value)}
          >
            <option value="">{t('Tất cả')}</option>
            <option value="TIN_DANG">{t('Tin đăng')}</option>
            <option value="NGUOI_DUNG">{t('Người dùng')}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="report-search">{t('Tìm kiếm')}</label>
          <input
            id="report-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('Tên, MSSV, tiêu đề hoặc danh mục…')}
          />
        </div>
      </div>

      <LoadState
        loading={state.loading}
        error={state.error}
        empty={!state.loading && !state.error && (!state.data || state.data.items.length === 0)}
        emptyText={t('Không có nhóm báo cáo nào phù hợp.')}
        reload={() => setTick((t) => t + 1)}
      />

      {state.data && state.data.items.length > 0 && (
        <>
          <table className="data-table">
              <thead>
                <tr>
                  <th>{t('Đối tượng')}</th>
                  <th>{t('Danh mục vi phạm')}</th>
                  <th>{t('Số báo cáo')}</th>
                  <th>{t('Gần nhất')}</th>
                  <th>{t('Kết luận')}</th>
                  <th>{t('Thao tác')}</th>
                </tr>
              </thead>
              <tbody>
                {state.data.items.map((group) => (
                  <tr key={`${group.targetType}-${group.targetId}-${group.category}-${group.status}-${group.decisionId ?? 'pending'}`}>
                    <td>
                      <strong>{group.targetLabel}</strong>
                      <div>
                        <small>
                          {TARGET_LABEL[group.targetType] ?? group.targetType} · {group.targetStatus}
                        </small>
                      </div>
                    </td>
                    <td>{group.category}</td>
                    <td>{group.reportCount}</td>
                    <td>{dateTime(group.latestReportAt)}</td>
                    <td>
                      {group.decision
                        ? `${CONCLUSION_LABEL[group.decision.conclusion] ?? group.decision.conclusion}${
                            group.decision.penaltyName ? ` (${group.decision.penaltyName})` : ''
                          }`
                        : t('Chờ xử lý')}
                    </td>
                    <td>
                      <button type="button" className="button" onClick={() => void openGroup(group)}>
                        {group.status === 'CHO_XU_LY' ? t('Xem & xử lý') : t('Xem chi tiết')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
          </table>
          <Pagination
            page={page}
            data={state.data}
            loading={state.loading}
            onPage={setPage}
            label={t('Phân trang nhóm báo cáo')}
          />
        </>
      )}

      {selected && (
        <Dialog
          title={t('Nhóm báo cáo: {0}', selected.targetLabel)}
          busy={submitting}
          onClose={closeDialog}
        >
          {detailLoading && (
            <p className="notice" role="status">
              {t('Đang tải chi tiết báo cáo…')}
            </p>
          )}
          {detailError && (
            <p className="notice notice-error" role="alert">
              {detailError}
            </p>
          )}
          {detail && (
            <div className="stack">
              <p>
                <strong>{t('Loại:')}</strong> {TARGET_LABEL[detail.targetType] ?? detail.targetType} ·{' '}
                <strong>{t('Danh mục:')}</strong> {detail.category} ·{' '}
                <strong>{t('Trạng thái đối tượng:')}</strong> {detail.targetStatus}
              </p>

              <h3>{t('Danh sách báo cáo trong nhóm (')}{detail.reports.length})</h3>
              <ul className="report-items">
                {detail.reports.map((item) => (
                  <li key={item.reportId}>
                    <div>
                      <strong>
                        {item.reporterName} ({item.reporterStudentId})
                      </strong>{' '}
                      · <small>{dateTime(item.createdAt)}</small>
                    </div>
                    <p>{item.description}</p>
                    {item.evidence.length > 0 && (
                      <div>
                        <small>{t('Bằng chứng')}</small>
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

              {detail.decision ? (
                <section className="decision-summary">
                  <h3>{t('Quyết định đã ghi nhận')}</h3>
                  <p>
                    <strong>{t('Kết luận:')}</strong>{' '}
                    {CONCLUSION_LABEL[detail.decision.conclusion] ?? detail.decision.conclusion}
                  </p>
                  {detail.decision.penaltyName && (
                    <p>
                      <strong>{t('Mức phạt:')}</strong> {detail.decision.penaltyName} (-
                      {detail.decision.penaltyPoints} {t('điểm)')}
                    </p>
                  )}
                  <p>
                    <strong>{t('Căn cứ:')}</strong> {detail.decision.basis}
                  </p>
                  <p>
                    <strong>{t('Người xử lý:')}</strong> {detail.decision.moderatorName} ·{' '}
                    {dateTime(detail.decision.decidedAt)}
                  </p>
                </section>
              ) : (
                <form className="stack" onSubmit={(e) => void handleResolve(e)}>
                  <h3>{t('Ra quyết định xử lý nhóm')}</h3>
                  {submitError && (
                    <p className="notice notice-error" role="alert">
                      {submitError}
                    </p>
                  )}

                  <div className="field">
                    <label htmlFor="resolve-conclusion">{t('Kết luận')}</label>
                    <select
                      id="resolve-conclusion"
                      value={conclusion}
                      onChange={(e) =>
                        setConclusion(
                          e.target.value as 'VI_PHAM' | 'KHONG_VI_PHAM' | 'KHONG_HOP_LE' | 'TRUNG',
                        )
                      }
                    >
                      <option value="VI_PHAM">{t('Vi phạm')}</option>
                      <option value="KHONG_VI_PHAM">{t('Không vi phạm')}</option>
                      <option value="KHONG_HOP_LE">{t('Không hợp lệ')}</option>
                      <option value="TRUNG">{t('Trùng')}</option>
                    </select>
                  </div>

                  {conclusion === 'VI_PHAM' && (
                    <div className="field">
                      <label htmlFor="resolve-penalty">{t('Mức phạt')}</label>
                      <select
                        id="resolve-penalty"
                        value={penaltyId}
                        onChange={(e) => setPenaltyId(e.target.value)}
                        required
                      >
                        {penalties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (-{p.points} {t('điểm)')}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {conclusion === 'TRUNG' && (
                    <div className="field">
                      <label htmlFor="resolve-original">{t('Quyết định gốc')}</label>
                      <select
                        id="resolve-original"
                        value={originalDecisionId}
                        onChange={(e) => setOriginalDecisionId(e.target.value)}
                        required
                      >
                        {duplicates.length === 0 ? (
                          <option value="">{t('Chưa có quyết định gốc')}</option>
                        ) : (
                          duplicates.map((d) => (
                            <option key={d.decisionId} value={d.decisionId}>
                              {d.targetLabel} · {d.category} ({CONCLUSION_LABEL[d.conclusion] ?? d.conclusion})
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  )}

                  <div className="field">
                    <label htmlFor="resolve-basis">
                      {t('Căn cứ xử lý')}{conclusion === 'TRUNG' ? t(' (tùy chọn)') : ''}
                    </label>
                    <textarea
                      id="resolve-basis"
                      rows={3}
                      maxLength={conclusion === 'VI_PHAM' ? 1000 : 2000}
                      value={basis}
                      onChange={(e) => setBasis(e.target.value)}
                      required={conclusion !== 'TRUNG'}
                      placeholder={t('Nhập căn cứ / lý do xử lý…')}
                    />
                  </div>

                  <div className="actions">
                    <button type="button" className="button" onClick={closeDialog} disabled={submitting}>
                      {t('Đóng')}
                    </button>
                    <button type="submit" className="button button-primary" disabled={submitting}>
                      {submitting ? t('Đang lưu…') : t('Xác nhận quyết định')}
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
