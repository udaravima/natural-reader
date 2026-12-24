const options = new URLSearchParams(location.search);
const root = document.documentElement;
root.dataset.look = options.get('look') === 'polarbear' ? 'polarbear' : 'blackforest';
root.dataset.theme = options.has('dark') ? 'dark' : 'light';
