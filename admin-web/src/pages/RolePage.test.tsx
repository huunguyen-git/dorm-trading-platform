import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api/client';
import RolePage from './RolePage';

vi.mock('../api/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/client')>(),
  api: vi.fn(),
}));

function RouteLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return <>
    <Link to="/categories">Danh mục</Link>
    <button onClick={() => navigate(-1)}>Quay lại</button>
    <RolePage permission={pathname === '/categories' ? 'categories' : 'overview'} role="admin" />
  </>;
}

afterEach(() => {
  cleanup();
  vi.mocked(api).mockReset();
});

it('clears errors and data when navigating between endpoints and back', async () => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND'))
    .mockResolvedValueOnce({ name: 'Giáo trình' })
    .mockResolvedValueOnce({ pending: 2 });
  render(<MemoryRouter initialEntries={['/overview']}><RouteLayout /></MemoryRouter>);

  expect(await screen.findByRole('alert')).toHaveTextContent('API endpoint chưa được triển khai.');
  fireEvent.click(screen.getByRole('link', { name: 'Danh mục' }));
  expect(await screen.findByText(/Giáo trình/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  expect(screen.queryByText(/Giáo trình/)).not.toBeInTheDocument();
  expect(await screen.findByText(/"pending": 2/)).toBeInTheDocument();
});
