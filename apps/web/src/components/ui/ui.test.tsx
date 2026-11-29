import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import {
  Button,
  DataTable,
  Dialog,
  Sparkline,
  StatusPill,
  TabPanel,
  Tabs,
  type Column,
} from './index';

describe('Dialog', () => {
  it('renders title and closes on Escape', async () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange} title="Edit">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Edit' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('Tabs', () => {
  it('switches panel by click', async () => {
    function Harness() {
      const [v, setV] = useState('one');
      return (
        <Tabs
          value={v}
          onValueChange={setV}
          items={[
            { value: 'one', label: 'One' },
            { value: 'two', label: 'Two' },
          ]}
        >
          <TabPanel value="one">First panel</TabPanel>
          <TabPanel value="two">Second panel</TabPanel>
        </Tabs>
      );
    }
    render(<Harness />);
    expect(screen.getByText('First panel')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByText('Second panel')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true');
  });
});

interface Row {
  id: string;
  name: string;
}
const columns: Column<Row>[] = [{ key: 'name', header: 'Name', cell: (r) => r.name }];

describe('DataTable', () => {
  it('shows a skeleton while loading', () => {
    render(<DataTable columns={columns} rows={undefined} loading rowKey={(r) => r.id} />);
    expect(screen.getByTestId('table-skeleton')).toBeInTheDocument();
  });

  it('shows the empty state for no rows', () => {
    render(
      <DataTable
        columns={columns}
        rows={[]}
        rowKey={(r) => r.id}
        empty={{ title: 'No students yet' }}
      />,
    );
    expect(screen.getByText('No students yet')).toBeInTheDocument();
  });

  it('renders one row per item plus the header', () => {
    render(
      <DataTable
        columns={columns}
        rows={[
          { id: '1', name: 'Asha' },
          { id: '2', name: 'Ravi' },
        ]}
        rowKey={(r) => r.id}
      />,
    );
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('Ravi')).toBeInTheDocument();
  });

  it('shows an error message', () => {
    render(
      <DataTable columns={columns} rows={undefined} error="Server down" rowKey={(r) => r.id} />,
    );
    expect(screen.getByText('Server down')).toBeInTheDocument();
  });

  it('scrolls horizontally inside its own wrapper', () => {
    const { container } = render(<DataTable columns={columns} rows={[]} rowKey={(r) => r.id} />);
    expect(container.querySelector('[data-table-scroll]')).toHaveClass('overflow-x-auto');
  });

  it('pagination calls onPageChange', async () => {
    const onPageChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={[{ id: '1', name: 'Asha' }]}
        rowKey={(r) => r.id}
        pagination={{ page: 1, limit: 20, total: 45, onPageChange }}
      />,
    );
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  });

  it('search input reports changes', async () => {
    const onChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={[]}
        rowKey={(r) => r.id}
        search={{ value: '', onChange, placeholder: 'Search students' }}
      />,
    );
    await userEvent.type(screen.getByPlaceholderText('Search students'), 'a');
    expect(onChange).toHaveBeenCalledWith('a');
  });
});

describe('StatusPill', () => {
  it('LIVE has a live dot and text', () => {
    const { container } = render(<StatusPill status="LIVE" />);
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(container.querySelector('.live-dot')).not.toBeNull();
  });

  it('DRAFT has no live dot', () => {
    const { container } = render(<StatusPill status="DRAFT" />);
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(container.querySelector('.live-dot')).toBeNull();
  });
});

describe('Sparkline', () => {
  it('renders nothing for one value', () => {
    const { container } = render(<Sparkline values={[3]} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('renders a polyline for a series', () => {
    const { container } = render(<Sparkline values={[1, 4, 2]} />);
    expect(container.querySelector('polyline')).not.toBeNull();
  });
});

describe('Button', () => {
  it('iconOnly exposes aria-label', () => {
    render(<Button iconOnly aria-label="Close" icon={<span>x</span>} />);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('gradient variant still behaves as a button', async () => {
    const onClick = vi.fn();
    render(
      <Button variant="gradient" onClick={onClick}>
        Go
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalled();
  });
});
