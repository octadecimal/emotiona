// The forms also work without this script: they then post to /api/signup
// directly, and the page they come back to shows the success line.
for (const form of /** @type {NodeListOf<HTMLFormElement>} */ (
  document.querySelectorAll('[data-signup]')
)) {
  const email = /** @type {HTMLInputElement} */ (form.querySelector('[name="email"]'));
  const company = /** @type {HTMLInputElement} */ (form.querySelector('[name="company"]'));
  const button = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
  const message = /** @type {HTMLElement} */ (form.querySelector('.done'));
  const label = button.textContent;

  /** @param {string} text @param {boolean} [isError] */
  const show = (text, isError = false) => {
    message.classList.toggle('error', isError);
    message.textContent = text;
  };

  const clear = () => {
    message.textContent = '';
    email.removeAttribute('aria-invalid');
    email.removeAttribute('aria-describedby');
  };

  const showInvalid = () => {
    show('Enter a valid email address.', true);
    email.setAttribute('aria-invalid', 'true');
    email.setAttribute('aria-describedby', message.id);
    email.focus();
  };

  const post = async () => {
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.value, company: company.value }),
      });
      if (response.ok) return 'joined';
      const { error } = await response.json();
      return error === 'invalid_email' ? 'invalid' : 'failed';
    } catch {
      return 'failed';
    }
  };

  // This script shows its own messages instead of the browser's.
  form.noValidate = true;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!email.checkValidity()) {
      showInvalid();
      return;
    }

    clear();
    button.disabled = true;
    button.textContent = 'Sending…';
    const result = await post();
    button.disabled = false;
    button.textContent = label;

    if (result === 'joined') {
      form.classList.add('sent');
      show(message.dataset.success ?? '');
      message.focus(); // The control that had focus is gone.
    } else if (result === 'invalid') {
      showInvalid();
    } else {
      show('That didn’t go through. Please try again.', true);
    }
  });
}
