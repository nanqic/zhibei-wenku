export function initBookshelfFilter(): void {
  const pills = document.querySelectorAll<HTMLButtonElement>('[data-filter]');
  const sections = document.querySelectorAll<HTMLElement>('[data-section-category]');
  const searchInput = document.getElementById('book-search') as HTMLInputElement | null;
  const searchClear = document.getElementById('search-clear') as HTMLButtonElement | null;
  const searchKbd = document.getElementById('search-kbd') as HTMLElement | null;
  const searchStatus = document.getElementById('search-status') as HTMLElement | null;
  const searchEmpty = document.getElementById('search-empty') as HTMLElement | null;
  const resetFilterBtn = document.getElementById('reset-filter-btn') as HTMLButtonElement | null;

  let activeCategory = '全部';

  function applyFilters(): void {
    const rawQuery = searchInput?.value.trim().toLowerCase() ?? '';
    const terms = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const isSearching = terms.length > 0;

    if (searchClear) searchClear.hidden = !rawQuery;
    if (searchKbd) searchKbd.hidden = Boolean(rawQuery);

    let totalMatched = 0;

    sections.forEach((sec) => {
      const secCategory = sec.dataset.sectionCategory ?? '';
      const categoryMatch = activeCategory === '全部' || secCategory === activeCategory;
      const groups = sec.querySelectorAll<HTMLElement>('[data-series-group]');

      let secMatched = 0;
      groups.forEach((group) => {
        const cards = group.querySelectorAll<HTMLElement>('.book-card');
        let groupMatched = 0;

        cards.forEach((card) => {
          const haystack = card.dataset.searchText ?? '';
          const textMatch = !isSearching || terms.every((term) => haystack.includes(term));
          const visible = categoryMatch && textMatch;
          card.hidden = !visible;
          if (visible) groupMatched += 1;
        });

        const groupCountEl = group.querySelector<HTMLElement>('[data-series-count]');
        if (groupCountEl) groupCountEl.textContent = `${groupMatched} 部`;
        group.hidden = !categoryMatch || groupMatched === 0;
        secMatched += groupMatched;
      });

      const countEl = sec.querySelector<HTMLElement>('[data-section-count]');
      if (countEl) countEl.textContent = `${secMatched} 部`;

      sec.hidden =
        isSearching || activeCategory !== '全部' ? !categoryMatch || secMatched === 0 : false;
      totalMatched += secMatched;
    });

    if (searchStatus) {
      if (isSearching) {
        searchStatus.hidden = false;
        searchStatus.textContent = `找到 ${totalMatched} 部相关典籍`;
      } else {
        searchStatus.hidden = true;
        searchStatus.textContent = '';
      }
    }

    if (searchEmpty) {
      searchEmpty.hidden = totalMatched > 0 || (!isSearching && activeCategory === '全部');
    }
  }

  function setCategory(cat: string): void {
    activeCategory = cat;
    pills.forEach((p) => p.setAttribute('aria-selected', String(p.dataset.filter === cat)));
    applyFilters();
  }

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      setCategory(pill.dataset.filter ?? '全部');
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', applyFilters);
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        applyFilters();
      }
    });
  }

  if (searchClear && searchInput) {
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      searchInput.focus();
      applyFilters();
    });
  }

  if (resetFilterBtn && searchInput) {
    resetFilterBtn.addEventListener('click', () => {
      searchInput.value = '';
      setCategory('全部');
      searchInput.focus();
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    if (searchInput) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
}
