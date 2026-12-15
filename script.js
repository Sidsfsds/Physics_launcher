document.addEventListener('DOMContentLoaded', () => {
  const pills = document.querySelectorAll('.pill[data-filter]');
  const cards = document.querySelectorAll('.card[data-category]');

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const filter = pill.getAttribute('data-filter');

      pills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');

      cards.forEach((card) => {
        const category = card.getAttribute('data-category');
        const show = filter === 'all' || category === filter;
        card.style.display = show ? 'flex' : 'none';
      });
    });
  });
});
