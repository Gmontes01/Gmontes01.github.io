/**
 * Generic Data Dashboard Component
 * Zero-dependency, lightweight, reusable table & KPI cards engine.
 */
class DataDashboard {
  constructor(config) {
    this.container = document.querySelector(config.container);
    this.data = config.data || [];
    this.columns = config.columns || [];
    this.kpis = config.kpis || [];
    this.filters = config.filters || [];
    this.pageSize = (config.pageSize === null || config.pageSize === 0) ? Infinity : (config.pageSize || 15);
    this.currentPage = 1;
    this.searchTerm = '';
    this.activeFilters = {};
    this.sortKey = config.defaultSortKey || null;
    this.sortDir = config.defaultSortDir || 'desc';

    this.filteredData = [...this.data];
    this.init();
  }

  init() {
    const filterDropdowns = this.filters.map(f => {
      const uniqueVals = [...new Set(this.data.map(r => r[f.key]).filter(Boolean))].sort();
      return `
        <select class="dashboard-filter" data-filter-key="${f.key}">
          <option value="">${f.label || 'All'}</option>
          ${uniqueVals.map(v => `<option value="${v}">${v}</option>`).join('')}
        </select>
      `;
    }).join('');

    this.container.innerHTML = `
      <div class="dashboard-wrapper">
        <div class="kpi-grid" id="kpiGrid"></div>
        
        <div class="dashboard-controls">
          <div class="dashboard-filters-group">
            <input type="text" class="dashboard-search" placeholder="Search entries..." id="dashboardSearch" />
            ${filterDropdowns}
          </div>
          <div class="dashboard-count" id="recordCount"></div>
        </div>

        <div class="table-responsive">
          <table class="dashboard-table">
            <thead><tr id="tableHeader"></tr></thead>
            <tbody id="tableBody"></tbody>
          </table>
        </div>

        <div class="dashboard-pagination" id="paginationControls"></div>
      </div>
    `;

    this.renderHeader();
    this.bindEvents();
    this.update();
  }

  bindEvents() {
    const searchInput = this.container.querySelector('#dashboardSearch');
    searchInput.addEventListener('input', (e) => {
      this.searchTerm = e.target.value.toLowerCase();
      this.currentPage = 1;
      this.update();
    });

    this.container.querySelectorAll('.dashboard-filter').forEach(select => {
      select.addEventListener('change', (e) => {
        const key = e.target.dataset.filterKey;
        this.activeFilters[key] = e.target.value;
        this.currentPage = 1;
        this.update();
      });
    });
  }

  renderKPIs(dataset = this.filteredData) {
    const kpiContainer = this.container.querySelector('#kpiGrid');
    if (!this.kpis.length) {
      kpiContainer.style.display = 'none';
      return;
    }

    kpiContainer.innerHTML = this.kpis.map(kpi => {
      const val = kpi.compute(dataset);
      return `
        <div class="kpi-card">
          <div class="kpi-title">${kpi.label}</div>
          <div class="kpi-value ${kpi.className ? kpi.className(val) : ''}">${val}</div>
        </div>
      `;
    }).join('');
  }

  renderHeader() {
    const thead = this.container.querySelector('#tableHeader');
    thead.innerHTML = this.columns.map(col => {
      const isSorted = this.sortKey === col.key;
      const arrow = isSorted ? (this.sortDir === 'asc' ? '▲' : '▼') : '';
      return `
        <th data-key="${col.key}" class="${col.sortable !== false ? 'sortable' : ''}">
          ${col.label} <span class="sort-indicator">${arrow}</span>
        </th>
      `;
    }).join('');

    thead.querySelectorAll('th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.key;
        if (this.sortKey === key) {
          this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          this.sortKey = key;
          this.sortDir = 'desc';
        }
        this.renderHeader();
        this.update();
      });
    });
  }

  update() {
    // 1. Filter by search term and dropdown filters
    this.filteredData = this.data.filter(row => {
      const matchesSearch = !this.searchTerm || Object.values(row).some(val =>
        String(val).toLowerCase().includes(this.searchTerm)
      );
      const matchesDropdowns = Object.entries(this.activeFilters).every(([key, filterVal]) => {
        if (!filterVal) return true;
        return String(row[key]) === String(filterVal);
      });
      return matchesSearch && matchesDropdowns;
    });

    // Update KPIs dynamically based on filtered results
    this.renderKPIs(this.filteredData);

    // 2. Sort
    if (this.sortKey) {
      this.filteredData.sort((a, b) => {
        let valA = a[this.sortKey];
        let valB = b[this.sortKey];

        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();

        if (valA < valB) return this.sortDir === 'asc' ? -1 : 1;
        if (valA > valB) return this.sortDir === 'asc' ? 1 : -1;
        return 0;
      });
    }

    // 3. Paginate
    const total = this.filteredData.length;
    const paginatedData = Number.isFinite(this.pageSize)
      ? this.filteredData.slice((this.currentPage - 1) * this.pageSize, this.currentPage * this.pageSize)
      : this.filteredData;

    // 4. Render Rows
    const tbody = this.container.querySelector('#tableBody');
    if (paginatedData.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${this.columns.length}" style="text-align:center; padding: 2rem;">No matching entries found</td></tr>`;
    } else {
      tbody.innerHTML = paginatedData.map(row => `
        <tr>
          ${this.columns.map(col => {
            const rawVal = row[col.key];
            const displayVal = col.render ? col.render(rawVal, row) : rawVal;
            const cls = [col.align ? 'text-' + col.align : '', col.cellClass || ''].filter(Boolean).join(' ');
            return `<td class="${cls}">${displayVal}</td>`;
          }).join('')}
        </tr>
      `).join('');
    }

    // 5. Update Record Count & Pagination UI
    this.container.querySelector('#recordCount').textContent = `Showing ${paginatedData.length} of ${total} records`;
    this.renderPagination(total);
  }

  renderPagination(total) {
    const totalPages = Number.isFinite(this.pageSize) ? Math.ceil(total / this.pageSize) : 1;
    const container = this.container.querySelector('#paginationControls');
    if (totalPages <= 1) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = `
      <button ${this.currentPage === 1 ? 'disabled' : ''} id="prevPage">Previous</button>
      <span>Page ${this.currentPage} of ${totalPages}</span>
      <button ${this.currentPage === totalPages ? 'disabled' : ''} id="nextPage">Next</button>
    `;

    container.querySelector('#prevPage')?.addEventListener('click', () => {
      if (this.currentPage > 1) {
        this.currentPage--;
        this.update();
      }
    });

    container.querySelector('#nextPage')?.addEventListener('click', () => {
      if (this.currentPage < totalPages) {
        this.currentPage++;
        this.update();
      }
    });
  }

  static parseCSV(csvText) {
    const lines = csvText.trim().split(/\r?\n/);
    const headers = lines[0].split(',').map(h => h.trim());

    return lines.slice(1).filter(l => l.trim().length > 0).map(line => {
      const values = [];
      let current = '';
      let inQuotes = false;

      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          values.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      values.push(current.trim());

      const row = {};
      headers.forEach((h, idx) => {
        row[h] = values[idx] ?? '';
      });
      return row;
    });
  }

  static parseCurrency(val) {
    if (val === undefined || val === null) return 0;
    const str = String(val).trim();
    if (str === '$ -' || str === '-' || str === '' || str === '0') return 0;
    const isNegative = str.includes('(') && str.includes(')');
    const num = parseFloat(str.replace(/[^0-9.]/g, ''));
    if (isNaN(num)) return 0;
    return isNegative ? -num : num;
  }

  static fmtCurrency(n) {
    return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  static fmtNegativeCurrency(n) {
    const formatted = '$' + Math.abs(n).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return `<span class="text-negative">-${formatted}</span>`;
  }

  static fmtPositiveCurrency(n) {
    return `<span class="text-positive">${DataDashboard.fmtCurrency(Math.abs(n))}</span>`;
  }

  static loadBettingTracker(selector = '#betting-dashboard') {
    const el = document.querySelector(selector);
    if (!el) return;

    const csvPath = el.getAttribute('data-csv') || 'technical_blog_folder/sports_betting/data/Sports Betting tracker.csv';
    fetch(encodeURI(csvPath) + '?v=' + Date.now())
      .then(res => {
        if (!res.ok) throw new Error(`Status ${res.status}: ${res.statusText}`);
        return res.text();
      })
      .then(csvText => {
        const rawRows = DataDashboard.parseCSV(csvText);
        const cleanData = rawRows.map((r, idx) => {
          const rawOdds = String(r['odds'] || '').trim();
          const oddsNum = parseFloat(rawOdds.replace(/[^0-9.-]/g, ''));
          const betPayout = DataDashboard.parseCurrency(r['bet payout']);
          const hedgePayout = DataDashboard.parseCurrency(r['hedge payout']);
          return {
            id: idx + 1,
            bet_number: Number(r['bet number']) || 0,
            date: (r['date'] || '').trim(),
            dateSort: new Date(r['date']).getTime() || 0,
            book_name: (r['book_name'] || '').trim(),
            promo: (r['promo'] || '').trim().toLowerCase(),
            description: (r['description'] || '').trim() || '—',
            side: (r['side'] || '').trim(),
            odds: rawOdds ? (rawOdds.startsWith('+') || rawOdds.startsWith('-') ? rawOdds : '+' + rawOdds.replace(/\.0$/, '')) : '—',
            oddsSort: isNaN(oddsNum) ? 0 : oddsNum,
            price: DataDashboard.parseCurrency(r['price']),
            bet_payout: betPayout,
            hedge_prob: (r['odds.1'] || '').trim(),
            hedge_cost: DataDashboard.parseCurrency(r['cost']),
            hedge_side: (r['side.1'] || '').trim(),
            hedge_payout: hedgePayout,
            total_cost: DataDashboard.parseCurrency(r['total cost']),
            min_payout: Math.min(betPayout, hedgePayout),
            max_payout: Math.max(betPayout, hedgePayout),
            min_pnl: DataDashboard.parseCurrency(r['minimum pnl']),
            max_pnl: DataDashboard.parseCurrency(r['maximum pnl']),
            actual_pnl: DataDashboard.parseCurrency(r['actual pnl']),
            notes: (r['notes'] || '').trim()
          };
        });

        new DataDashboard({
          container: selector,
          data: cleanData,
          pageSize: Infinity,
          defaultSortKey: 'id',
          defaultSortDir: 'asc',
          filters: [
            { key: 'book_name', label: 'All Sportsbooks' },
            { key: 'promo', label: 'All Promo Types' }
          ],
          kpis: [
            {
              label: 'Total Net PnL',
              compute: (data) => {
                const total = data.reduce((sum, r) => sum + r.actual_pnl, 0);
                return DataDashboard.fmtCurrency(total);
              },
              className: (val) => val.startsWith('-') ? 'text-negative' : 'text-positive'
            },
            {
              label: 'Total Capital Deployed',
              compute: (data) => {
                const total = data.reduce((sum, r) => sum + Math.abs(r.total_cost), 0);
                return DataDashboard.fmtCurrency(total);
              }
            },
            {
              label: 'Total Wagers',
              compute: (data) => String(data.length)
            },
            {
              label: 'Avg PnL / Wager',
              compute: (data) => {
                if (!data.length) return '$0.00';
                const avg = data.reduce((sum, r) => sum + r.actual_pnl, 0) / data.length;
                return DataDashboard.fmtCurrency(avg);
              },
              className: (val) => val.startsWith('-') ? 'text-negative' : 'text-positive'
            }
          ],
          columns: [
            { key: 'dateSort', label: 'Date', cellClass: 'col-nowrap', render: (_, r) => r.date },
            { key: 'book_name', label: 'Book', cellClass: 'col-nowrap', render: (v) => `<span class="badge badge-blue">${v}</span>` },
            { key: 'promo', label: 'Promo', render: (v) => `<span class="badge badge-green">${v}</span>` },
            { key: 'description', label: 'Event / Market', cellClass: 'col-wrap' },
            { key: 'side', label: 'Book Side', cellClass: 'col-wrap' },
            { key: 'oddsSort', label: 'Odds', align: 'right', cellClass: 'col-nowrap', render: (_, r) => r.odds },
            { key: 'price', label: 'Stake', align: 'right', cellClass: 'col-nowrap', render: (v) => DataDashboard.fmtNegativeCurrency(v) },
            { key: 'hedge_side', label: 'Hedge Side', cellClass: 'col-wrap' },
            { key: 'hedge_cost', label: 'Hedge Cost', align: 'right', cellClass: 'col-nowrap', render: (v) => DataDashboard.fmtNegativeCurrency(v) },
            { key: 'total_cost', label: 'Total Outlay', align: 'right', cellClass: 'col-nowrap', render: (v) => DataDashboard.fmtNegativeCurrency(v) },
            { key: 'min_payout', label: 'Min Payout', align: 'right', cellClass: 'col-nowrap', render: (v) => DataDashboard.fmtPositiveCurrency(v) },
            { key: 'max_payout', label: 'Max Payout', align: 'right', cellClass: 'col-nowrap', render: (v) => DataDashboard.fmtPositiveCurrency(v) },
            {
              key: 'actual_pnl',
              label: 'Actual PnL',
              align: 'right',
              cellClass: 'col-nowrap',
              render: (v) => `<span class="${v >= 0 ? 'text-positive' : 'text-negative'}">${DataDashboard.fmtCurrency(v)}</span>`
            },
            { key: 'notes', label: 'Notes', sortable: false, cellClass: 'col-wrap' }
          ]
        });
      })
      .catch(err => {
        console.error(err);
        el.innerHTML = `<p style="color:#f87171;">Error loading dashboard data: ${err.message}</p>`;
      });
  }
}

window.DataDashboard = DataDashboard;