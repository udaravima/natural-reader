const mode = document.querySelector('#mode');
function setNight(night) {
    document.documentElement.dataset.theme = night ? 'dark' : 'light';
    mode.textContent = night ? 'Use Polar Bear' : 'Use Black Forest';
}
setNight(matchMedia('(prefers-color-scheme: dark)').matches);
mode.onclick = () => setNight(document.documentElement.dataset.theme !== 'dark');

const projects = [...document.querySelectorAll('[data-project]')];
const answer = document.querySelector('#answer');
const sources = document.querySelector('#sources');
const quote = document.querySelector('#quote');
const evidence = {
    harbor: 'The harbor lighthouse flashes twice every 30 seconds.',
    hill: 'The observatory beacon flashes three times every 45 seconds.',
};

function compare() {
    const selected = projects.filter(button => button.getAttribute('aria-pressed') === 'true');
    for (const button of projects) button.disabled = selected.length === 1 && selected.includes(button);
    answer.textContent = selected.length === 2
        ? 'The harbor lighthouse flashes twice. The hill beacon flashes three times.'
        : selected[0].dataset.project === 'hill'
            ? 'The hill beacon flashes three times. This file mentions no light that flashes twice.'
            : 'The harbor lighthouse flashes twice every 30 seconds.';
    quote.hidden = true;
    sources.replaceChildren();
    for (const project of selected) {
        const source = document.createElement('button');
        source.textContent = project.textContent + ' · README.md · p. 1';
        source.setAttribute('aria-pressed', 'false');
        source.onclick = () => {
            for (const button of sources.children) button.setAttribute('aria-pressed', String(button === source));
            quote.textContent = evidence[project.dataset.project];
            quote.hidden = false;
        };
        sources.append(source);
    }
}
for (const button of projects) {
    button.onclick = () => {
        button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
        compare();
    };
}
compare();
