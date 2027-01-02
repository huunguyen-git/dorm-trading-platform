import { systemText, useTranslation } from '../i18n';
import { useEffect, useState } from 'react';
import { api as request } from '../api/client';
import { errorMessage, LoadState } from '../gov/shared';

type CategoryTree = { id: string; name: string; parentId?: string | null; description?: string | null; children?: CategoryTree[] };
type CategoriesResponse = { tree?: CategoryTree[] };

function treeRows(nodes: CategoryTree[], depth = 0): { node: CategoryTree; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...treeRows(node.children ?? [], depth + 1)]);
}

export default function CategoriesPage() {
  const t = useTranslation();
  const [state, setState] = useState<{ data?: CategoriesResponse; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    void request<CategoriesResponse>('/categories', { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ data, loading: false }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ error: errorMessage(error), loading: false }); },
    );
    return () => controller.abort();
  }, [tick]);

  const reload = () => setTick((value) => value + 1);
  const rows = state.data ? treeRows(state.data.tree ?? []) : [];

  return <section className="page-content gov-page">
    <header className="page-heading gov-page-heading">
      <div>
        <p className="eyebrow">{t('DANH MỤC TIN ĐĂNG')}</p>
        <h1>{t('Danh mục')}</h1>
        <p>{t('Danh mục đang hiển thị dùng cho tin đăng và tìm kiếm công khai.')}</p>
      </div>
      <button type="button" className="button" disabled={state.loading} onClick={reload}>{t('Tải lại')}</button>
    </header>
    <section className="gov-card" aria-label={t('Danh sách danh mục')}>
      <LoadState loading={state.loading} error={state.error} empty={state.data !== undefined && rows.length === 0}
        emptyText={t('Chưa có danh mục nào.')} reload={reload} />
      {rows.length > 0 && <div className="gov-table-wrap">
        <table className="gov-table">
          <caption className="gov-sr-only">{t('Cây danh mục')}</caption>
          <thead><tr><th scope="col">{t('Tên danh mục')}</th><th scope="col">{t('Mã')}</th><th scope="col">{t('Mô tả')}</th></tr></thead>
          <tbody>{rows.map(({ node, depth }) => <tr key={node.id}>
            <td data-label={t('Tên danh mục')} style={{ paddingLeft: depth * 22 + 10 }}>
              <strong>{systemText(node.name)}</strong>
            </td>
            <td data-label={t('Mã')}><span className="gov-muted">{node.id}</span></td>
            <td data-label={t('Mô tả')}>{systemText(node.description) || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  </section>;
}
