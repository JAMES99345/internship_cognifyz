const authView = document.querySelector("#auth-view");
const dashboardView = document.querySelector("#dashboard-view");
const authForm = document.querySelector("#auth-form");
const ideaForm = document.querySelector("#idea-form");
const ideaList = document.querySelector("#idea-list");
const modalElement = document.querySelector("#idea-modal");
const ideaModal = new bootstrap.Modal(modalElement);
const appToast = new bootstrap.Toast(document.querySelector("#app-toast"), { delay: 3200 });
const isGitHubPages = window.location.hostname.endsWith(".github.io")
  || new URLSearchParams(window.location.search).get("preview") === "github-pages";
const previewProfilesKey = "cognifyz.task6.preview.profiles.v1";
const previewSessionKey = "cognifyz.task6.preview.session.v1";
let authMode = "login";
let csrfToken = "";
let user = null;
let ideas = [];
let currentFilter = "All";
let saving = false;

function previewError(message, details = {}, status = 400) {
  const error = new Error(message);
  error.details = details;
  error.status = status;
  return error;
}

function readPreviewProfiles() {
  const serialized = localStorage.getItem(previewProfilesKey);
  if (!serialized) return [];
  const profiles = JSON.parse(serialized);
  if (!Array.isArray(profiles)) throw new Error("Browser preview profiles are not in the expected format.");
  return profiles;
}

function savePreviewProfiles(profiles) {
  localStorage.setItem(previewProfilesKey, JSON.stringify(profiles));
}

function previewAccount(profile) {
  return { id: profile.id, name: profile.name, email: profile.email };
}

function previewSessionProfile() {
  const sessionEmail = localStorage.getItem(previewSessionKey);
  if (!sessionEmail) throw previewError("Please sign in to continue.", {}, 401);
  const profile = readPreviewProfiles().find((item) => item.email === sessionEmail);
  if (!profile) {
    localStorage.removeItem(previewSessionKey);
    throw previewError("Your browser preview profile could not be found. Create it again to continue.", {}, 401);
  }
  return profile;
}

function validatePreviewRegistration(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const details = {};
  if (name.length < 2 || name.length > 80) details.name = "Name must be between 2 and 80 characters.";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) details.email = "Enter a valid email address.";
  if (password.length < 10 || password.length > 128) details.password = "Password must be between 10 and 128 characters.";
  else if (/\s/.test(password)) details.password = "Do not include spaces.";
  else if (!/[A-Z]/.test(password)) details.password = "Include an uppercase letter.";
  else if (!/[a-z]/.test(password)) details.password = "Include a lowercase letter.";
  else if (!/\d/.test(password)) details.password = "Include a number.";
  else if (!/[^A-Za-z0-9\s]/.test(password)) details.password = "Include a symbol.";
  if (Object.keys(details).length) throw previewError("Please correct the highlighted fields.", details);
  return { name, email };
}

function validatePreviewIdea(body) {
  const idea = {
    title: typeof body.title === "string" ? body.title.trim() : "",
    category: typeof body.category === "string" ? body.category.trim() : "",
    status: typeof body.status === "string" ? body.status.trim() : "",
    description: typeof body.description === "string" ? body.description.trim() : "",
  };
  const details = {};
  if (idea.title.length < 3 || idea.title.length > 80) details.title = "Title must be between 3 and 80 characters.";
  if (!["Design", "Development", "Research", "Marketing"].includes(idea.category)) details.category = "Choose one of the listed categories.";
  if (!["Planned", "In progress", "Completed"].includes(idea.status)) details.status = "Choose one of the listed statuses.";
  if (idea.description.length > 500) details.description = "Description must be 500 characters or fewer.";
  if (Object.keys(details).length) throw previewError("Please correct the highlighted fields.", details);
  return idea;
}

function requestPreviewApi(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  if (url === "/api/auth/register" && method === "POST") {
    const { name, email } = validatePreviewRegistration(body);
    const profiles = readPreviewProfiles();
    if (profiles.some((profile) => profile.email === email)) {
      throw previewError("A browser preview profile with this email already exists.", { email: "Use another email or sign in." }, 409);
    }
    const profile = {
      id: crypto.randomUUID(),
      name,
      email,
      ideas: [],
    };
    savePreviewProfiles([...profiles, profile]);
    localStorage.setItem(previewSessionKey, email);
    return { user: previewAccount(profile), csrfToken: "browser-preview" };
  }
  if (url === "/api/auth/login" && method === "POST") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw previewError("Enter a valid email address.", { email: "Enter a valid email address." });
    }
    if (typeof body.password !== "string" || body.password.length === 0) {
      throw previewError("Enter your password.", { password: "Enter your password." });
    }
    const profile = readPreviewProfiles().find((item) => item.email === email);
    if (!profile) throw previewError("No browser preview profile exists for this email. Create an account first.", {}, 401);
    localStorage.setItem(previewSessionKey, email);
    return { user: previewAccount(profile), csrfToken: "browser-preview" };
  }
  if (url === "/api/auth/me" && method === "GET") {
    const profile = previewSessionProfile();
    return { user: previewAccount(profile), csrfToken: "browser-preview" };
  }
  if (url === "/api/auth/logout" && method === "POST") {
    localStorage.removeItem(previewSessionKey);
    return null;
  }

  const profile = previewSessionProfile();
  if (url === "/api/ideas" && method === "GET") return profile.ideas;
  if (url === "/api/ideas" && method === "POST") {
    const idea = validatePreviewIdea(body);
    const created = { id: crypto.randomUUID(), ...idea, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    profile.ideas = [created, ...profile.ideas];
    savePreviewProfiles(readPreviewProfiles().map((item) => item.email === profile.email ? profile : item));
    return created;
  }

  const itemMatch = url.match(/^\/api\/ideas\/([^/]+)$/);
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]);
    const index = profile.ideas.findIndex((idea) => idea.id === id);
    if (index < 0) throw previewError("Idea not found.", {}, 404);
    if (method === "GET") return profile.ideas[index];
    if (method === "PUT") {
      const idea = validatePreviewIdea(body);
      profile.ideas[index] = { ...profile.ideas[index], ...idea, updatedAt: new Date().toISOString() };
      savePreviewProfiles(readPreviewProfiles().map((item) => item.email === profile.email ? profile : item));
      return profile.ideas[index];
    }
    if (method === "DELETE") {
      profile.ideas = profile.ideas.filter((idea) => idea.id !== id);
      savePreviewProfiles(readPreviewProfiles().map((item) => item.email === profile.email ? profile : item));
      return null;
    }
  }
  throw previewError("API endpoint not found.", {}, 404);
}

function setPreviewDisclosure() {
  if (!isGitHubPages) return;
  document.title = "Cognifyz browser preview";
  document.querySelector('meta[name="description"]').content = "A browser-only Cognifyz demo. Preview profiles and ideas are stored only in this browser; no password is checked or saved.";
  document.querySelector("#auth-session-label").textContent = "Browser-only demo";
  document.querySelector("#auth-topline-label").textContent = "COGNIFYZ / BROWSER PREVIEW";
  document.querySelector("#auth-security-message").textContent = "Demo only: passwords are not checked or saved. Do not enter a real password.";
  document.querySelector(".auth-topline .bi-lock-fill").className = "bi bi-info-circle-fill";
  document.querySelector(".auth-security i").className = "bi bi-info-circle";
  document.querySelector("#auth-story-copy").textContent = "Explore the Cognifyz workspace in a browser-only preview. Nothing is sent to a server, and this demo does not provide secure accounts.";
  document.querySelector("#story-feature-one").textContent = "Demo sign-in only";
  document.querySelector("#story-feature-two").textContent = "Saved in this browser";
  document.querySelector("#story-feature-three").textContent = "Try the ideas board";
  document.querySelector("#auth-footer-note").textContent = "Preview data is local to this browser and is not private or shared.";
  document.querySelector("#dashboard-hero-copy").textContent = "Your preview ideas are saved in this browser only.";
  document.querySelector("#workspace-eyebrow").textContent = "BROWSER-ONLY WORKSPACE";
  document.querySelector("#stat-storage-note").textContent = "Saved in this browser";
  document.querySelector("#board-eyebrow").textContent = "BROWSER PREVIEW BOARD";
  document.querySelector("#dashboard-storage-note").textContent = "Demo only: this browser stores your profile and ideas locally. There is no secure account or shared database.";
  document.querySelector("#dashboard-storage-icon").className = "bi bi-info-circle";
}

function showToast(message) {
  document.querySelector("#toast-message").textContent = message;
  appToast.show();
}

function refreshScrollAnimations() {
  if (window.AOS) AOS.refreshHard();
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

async function requestApi(url, options = {}) {
  if (isGitHubPages) {
    try {
      const data = requestPreviewApi(url, options);
      return data;
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error("Browser preview data is invalid JSON.");
      throw error;
    }
  }

  const headers = { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers };
  if (csrfToken && options.method && options.method !== "GET") headers["X-CSRF-Token"] = csrfToken;

  let response;
  try {
    response = await fetch(url, { ...options, headers, credentials: "same-origin" });
  } catch {
    throw new Error("Cannot reach the server. Check that Task 6 is running and try again.");
  }

  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("The server returned an unexpected response. Reload the page and try again.");
  }
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || `The server returned an error (${response.status}).`);
    error.status = response.status;
    error.details = payload.details || {};
    throw error;
  }
  return payload.data;
}

function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === "register";
  document.querySelector("#login-tab").classList.toggle("active", !registering);
  document.querySelector("#register-tab").classList.toggle("active", registering);
  document.querySelector("#login-tab").setAttribute("aria-selected", String(!registering));
  document.querySelector("#register-tab").setAttribute("aria-selected", String(registering));
  document.querySelector("#name-field").hidden = !registering;
  document.querySelector("#name-field").classList.toggle("field-enter", registering);
  document.querySelector("#auth-name").required = registering;
  document.querySelector("#auth-password").autocomplete = registering ? "new-password" : "current-password";
  document.querySelector("#password-hint").hidden = !registering;
  document.querySelector("#password-hint").classList.toggle("field-enter", registering);
  document.querySelector("#auth-eyebrow").textContent = registering ? "YOUR NEXT CHAPTER" : "WELCOME BACK";
  document.querySelector("#auth-title").textContent = registering ? "Create your account." : "Sign in to your space.";
  document.querySelector("#auth-subtitle").textContent = isGitHubPages
    ? (registering ? "Set up a preview profile in this browser." : "Your preview profile is stored only in this browser.")
    : (registering ? "Set up a private place to keep your team’s ideas." : "Your ideas are waiting right where you left them.");
  document.querySelector("#auth-submit").innerHTML = `${registering ? "Create account" : "Sign in"} <i class="bi bi-arrow-right" aria-hidden="true"></i>`;
  document.querySelector("#auth-switch").innerHTML = registering
    ? 'Already have an account? <button type="button" class="text-button" data-switch="login">Sign in</button>'
    : 'New to Cognifyz? <button type="button" class="text-button" data-switch="register">Create an account</button>';
  document.querySelector("#auth-message").textContent = "";
  clearAuthErrors();
}

function clearAuthErrors() {
  ["name", "email", "password"].forEach((field) => {
    document.querySelector(`#${field}-error`).textContent = "";
    document.querySelector(`#auth-${field}`).removeAttribute("aria-invalid");
  });
}

function displayAuthError(error) {
  if (error.details && Object.keys(error.details).length > 0) {
    Object.entries(error.details).forEach(([field, message]) => {
      const input = document.querySelector(`#auth-${field}`);
      const errorElement = document.querySelector(`#${field}-error`);
      if (input && errorElement) {
        input.setAttribute("aria-invalid", "true");
        errorElement.textContent = message;
      }
    });
  } else {
    document.querySelector("#auth-message").textContent = error.message;
  }
}

function showAuth(message = "") {
  user = null;
  csrfToken = "";
  document.body.dataset.view = "auth";
  dashboardView.hidden = true;
  authView.hidden = false;
  authView.classList.remove("view-enter");
  void authView.offsetWidth;
  authView.classList.add("view-enter");
  setAuthMode("login");
  authForm.reset();
  document.querySelector("#auth-message").textContent = message;
  refreshScrollAnimations();
}

function showDashboard(account) {
  authForm.reset();
  clearAuthErrors();
  document.body.dataset.view = "dashboard";
  user = account.user;
  csrfToken = account.csrfToken;
  authView.hidden = true;
  dashboardView.hidden = false;
  dashboardView.classList.remove("view-enter");
  void dashboardView.offsetWidth;
  dashboardView.classList.add("view-enter");
  document.querySelector("#user-name").textContent = user.name;
  document.querySelector("#user-avatar").textContent = user.name.trim().charAt(0).toUpperCase();
  document.title = isGitHubPages ? "Cognifyz browser preview | Your ideas" : "Your ideas | Cognifyz";
  currentFilter = "All";
  document.querySelector("#status-filter").value = "All";
  loadIdeas();
  refreshScrollAnimations();
}

async function restoreSession() {
  setPreviewDisclosure();
  try {
    const account = await requestApi("/api/auth/me");
    showDashboard(account);
  } catch (error) {
    if (error.status === 401) {
      showAuth();
      return;
    }
    showAuth(error.message);
  }
}

function updateStats() {
  document.querySelector("#stat-total").textContent = String(ideas.length);
  document.querySelector("#stat-progress").textContent = String(ideas.filter((idea) => idea.status === "In progress").length);
  document.querySelector("#stat-completed").textContent = String(ideas.filter((idea) => idea.status === "Completed").length);
}

function formatUpdatedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Updated recently";
  return `Updated ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date)}`;
}

function renderIdeas() {
  const filteredIdeas = currentFilter === "All" ? ideas : ideas.filter((idea) => idea.status === currentFilter);
  document.querySelector("#result-count").textContent = `${filteredIdeas.length} ${filteredIdeas.length === 1 ? "idea" : "ideas"}`;
  updateStats();
  if (filteredIdeas.length === 0) {
    ideaList.innerHTML = `<div class="col-12"><div class="empty-state"><i class="bi bi-lightbulb" aria-hidden="true"></i><strong>No ideas here yet.</strong><span>Add one to give your next thought a place to grow.</span></div></div>`;
    return;
  }
  ideaList.innerHTML = filteredIdeas.map((idea, index) => `
    <div class="col-12 col-md-6 col-xl-4" data-aos="fade-up" data-aos-delay="${Math.min(index % 3, 2) * 70}">
      <article class="idea-card">
        <div class="idea-card-top"><span class="category-tag">${escapeText(idea.category)}</span><span class="status-pill" data-status="${escapeText(idea.status)}">${escapeText(idea.status)}</span></div>
        <h3>${escapeText(idea.title)}</h3>
        <p>${escapeText(idea.description || "No description added yet.")}</p>
        <div class="idea-meta">${escapeText(formatUpdatedAt(idea.updatedAt))}</div>
        <div class="idea-actions"><button class="btn btn-outline-primary" type="button" data-edit="${escapeText(idea.id)}"><i class="bi bi-pencil-square me-1" aria-hidden="true"></i>Edit</button><button class="btn btn-outline-danger" type="button" data-delete="${escapeText(idea.id)}"><i class="bi bi-trash3 me-1" aria-hidden="true"></i>Delete</button></div>
      </article>
    </div>`).join("");
  refreshScrollAnimations();
}

function showIdeaSkeletons() {
  ideaList.innerHTML = Array.from({ length: 3 }, () => `
    <div class="col-12 col-md-6 col-xl-4" aria-hidden="true">
      <div class="idea-skeleton"><span></span><span></span><span></span><span></span></div>
    </div>`).join("");
}

async function loadIdeas() {
  ideaList.setAttribute("aria-busy", "true");
  showIdeaSkeletons();
  document.querySelector("#page-message").textContent = "";
  try {
    ideas = await requestApi("/api/ideas");
    renderIdeas();
    ideaList.setAttribute("aria-busy", "false");
  } catch (error) {
    if (error.status === 401) {
      showAuth("Your session expired. Please sign in again.");
      return;
    }
    document.querySelector("#page-message").textContent = error.message;
    ideaList.innerHTML = `<div class="col-12"><div class="empty-state"><i class="bi bi-cloud-slash" aria-hidden="true"></i><strong>Couldn’t load your ideas.</strong><span>Check your connection, then try again.</span><button class="btn btn-outline-primary btn-sm mt-2" id="retry-load" type="button">Retry</button></div></div>`;
    document.querySelector("#retry-load").addEventListener("click", loadIdeas);
    ideaList.setAttribute("aria-busy", "false");
  } finally {
    if (ideaList.getAttribute("aria-busy") !== "false") ideaList.setAttribute("aria-busy", "false");
  }
}

function clearIdeaValidation() {
  ideaForm.classList.remove("was-validated");
  ideaForm.querySelectorAll(".is-invalid").forEach((input) => input.classList.remove("is-invalid"));
  document.querySelector("#modal-error").textContent = "";
}

function openIdeaModal(idea = null) {
  ideaForm.reset();
  document.querySelector("#idea-id").value = idea ? idea.id : "";
  document.querySelector("#idea-title").value = idea ? idea.title : "";
  document.querySelector("#idea-category").value = idea ? idea.category : "";
  document.querySelector("#idea-status").value = idea ? idea.status : "Planned";
  document.querySelector("#idea-description").value = idea ? idea.description : "";
  document.querySelector("#description-count").textContent = `${idea ? idea.description.length : 0} / 500`;
  document.querySelector("#modal-title").textContent = idea ? "Edit idea" : "Add an idea";
  document.querySelector("#save-idea").textContent = idea ? "Save changes" : "Save idea";
  clearIdeaValidation();
  ideaModal.show();
  modalElement.addEventListener("shown.bs.modal", () => document.querySelector("#idea-title").focus(), { once: true });
}

function validateIdeaForm() {
  ideaForm.classList.add("was-validated");
  const title = document.querySelector("#idea-title");
  const description = document.querySelector("#idea-description");
  title.setCustomValidity(title.value.trim().length < 3 ? "invalid" : "");
  const valid = ideaForm.checkValidity();
  ideaForm.querySelectorAll("input, select, textarea").forEach((input) => input.classList.toggle("is-invalid", !input.checkValidity()));
  title.setCustomValidity("");
  description.setCustomValidity("");
  return valid;
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearAuthErrors();
  const submitButton = document.querySelector("#auth-submit");
  submitButton.disabled = true;
  submitButton.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Please wait';
  document.querySelector("#auth-message").textContent = "";
  const payload = {
    email: document.querySelector("#auth-email").value.trim(),
    password: document.querySelector("#auth-password").value,
  };
  if (authMode === "register") payload.name = document.querySelector("#auth-name").value.trim();
  try {
    const endpoint = authMode === "register" ? "/api/auth/register" : "/api/auth/login";
    const account = await requestApi(endpoint, { method: "POST", body: JSON.stringify(payload) });
    showDashboard(account);
  } catch (error) {
    displayAuthError(error);
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = `${authMode === "register" ? "Create account" : "Sign in"} <i class="bi bi-arrow-right" aria-hidden="true"></i>`;
  }
});

document.querySelector("#login-tab").addEventListener("click", () => setAuthMode("login"));
document.querySelector("#register-tab").addEventListener("click", () => setAuthMode("register"));
document.querySelector("#auth-switch").addEventListener("click", (event) => {
  const button = event.target.closest("[data-switch]");
  if (button) setAuthMode(button.dataset.switch);
});
document.querySelector("#password-toggle").addEventListener("click", (event) => {
  const password = document.querySelector("#auth-password");
  const show = password.type === "password";
  password.type = show ? "text" : "password";
  event.currentTarget.textContent = show ? "Hide" : "Show";
  event.currentTarget.setAttribute("aria-pressed", String(show));
});

document.querySelector("#logout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await requestApi("/api/auth/logout", { method: "POST" });
    showAuth("You’re signed out.");
    document.title = "Secure workspace | Cognifyz";
  } catch (error) {
    if (error.status === 401) {
      showAuth("Your session expired. Please sign in again.");
    } else {
      document.querySelector("#page-message").textContent = error.message;
    }
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#add-idea").addEventListener("click", () => openIdeaModal());
document.querySelector("#status-filter").addEventListener("change", (event) => {
  currentFilter = event.target.value;
  renderIdeas();
});
document.querySelector("#idea-description").addEventListener("input", (event) => {
  document.querySelector("#description-count").textContent = `${event.target.value.length} / 500`;
});
ideaForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving || !validateIdeaForm()) return;
  const id = document.querySelector("#idea-id").value;
  const idea = {
    title: document.querySelector("#idea-title").value.trim(),
    category: document.querySelector("#idea-category").value,
    status: document.querySelector("#idea-status").value,
    description: document.querySelector("#idea-description").value.trim(),
  };
  const button = document.querySelector("#save-idea");
  saving = true;
  button.disabled = true;
  document.querySelector("#modal-error").textContent = "";
  try {
    const savedIdea = await requestApi(id ? `/api/ideas/${encodeURIComponent(id)}` : "/api/ideas", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(idea),
    });
    if (id) ideas = ideas.map((item) => item.id === id ? savedIdea : item);
    else ideas = [savedIdea, ...ideas];
    renderIdeas();
    ideaModal.hide();
    showToast(id ? "Your changes are saved." : "Your new idea is saved.");
  } catch (error) {
    if (error.status === 401) {
      showAuth("Your session expired. Please sign in again.");
      return;
    }
    document.querySelector("#modal-error").textContent = error.message;
    Object.keys(error.details || {}).forEach((field) => {
      const input = document.querySelector(`#idea-${field}`);
      if (input) input.classList.add("is-invalid");
    });
  } finally {
    saving = false;
    button.disabled = false;
  }
});

ideaList.addEventListener("click", async (event) => {
  const editButton = event.target.closest("[data-edit]");
  const deleteButton = event.target.closest("[data-delete]");
  if (editButton) {
    const idea = ideas.find((item) => item.id === editButton.dataset.edit);
    if (idea) openIdeaModal(idea);
  }
  if (deleteButton) {
    const idea = ideas.find((item) => item.id === deleteButton.dataset.delete);
    if (!idea || !window.confirm(`Delete “${idea.title}”? This cannot be undone.`)) return;
    deleteButton.disabled = true;
    try {
      await requestApi(`/api/ideas/${encodeURIComponent(idea.id)}`, { method: "DELETE" });
      ideas = ideas.filter((item) => item.id !== idea.id);
      renderIdeas();
      showToast("Idea deleted from your workspace.");
    } catch (error) {
      if (error.status === 401) {
        showAuth("Your session expired. Please sign in again.");
      } else {
        document.querySelector("#page-message").textContent = error.message;
        deleteButton.disabled = false;
      }
    }
  }
});

modalElement.addEventListener("hidden.bs.modal", clearIdeaValidation);
if (window.AOS) {
  AOS.init({
    duration: 650,
    easing: "ease-out-cubic",
    once: true,
    offset: 28,
    disable: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  });
}
restoreSession();
