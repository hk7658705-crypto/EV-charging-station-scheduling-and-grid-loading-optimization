/**
 * main.js
 * Handles shared navigation:
 * - Hamburger menu (mobile slide-in drawer with overlay & desktop collapse)
 * - Active sidebar tab highlighting
 * - Dynamic footer year
 */

(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", function () {
    initFooterYear();
    initActiveNav();
    initSidebarDrawer();
  });

  function initFooterYear() {
    var yearEl = document.getElementById("footer-year");
    if (yearEl) {
      yearEl.textContent = String(new Date().getFullYear());
    }
  }

  function initActiveNav() {
    var currentFile = window.location.pathname.split("/").pop() || "index.html";
    var navLinks = document.querySelectorAll(".sidebar-nav a");
    navLinks.forEach(function (link) {
      var href = link.getAttribute("href");
      if (href === currentFile) {
        link.classList.add("active");
        link.setAttribute("aria-current", "page");
      } else {
        link.classList.remove("active");
        link.removeAttribute("aria-current");
      }
    });
  }

  function initSidebarDrawer() {
    var hamburgerBtn = document.getElementById("hamburger-btn");
    var sidebar = document.getElementById("sidebar");
    var overlay = document.getElementById("sidebar-overlay");
    var closeBtn = document.getElementById("sidebar-close-btn");

    if (!hamburgerBtn || !sidebar) return;

    function isMobileViewport() {
      return window.innerWidth < 900;
    }

    function openMobileDrawer() {
      sidebar.classList.add("mobile-open");
      if (overlay) overlay.classList.add("active");
      hamburgerBtn.setAttribute("aria-expanded", "true");
      document.body.style.overflow = "hidden";
    }

    function closeMobileDrawer() {
      sidebar.classList.remove("mobile-open");
      if (overlay) overlay.classList.remove("active");
      hamburgerBtn.setAttribute("aria-expanded", "false");
      document.body.style.overflow = "";
    }

    hamburgerBtn.addEventListener("click", function () {
      if (isMobileViewport()) {
        if (sidebar.classList.contains("mobile-open")) {
          closeMobileDrawer();
        } else {
          openMobileDrawer();
        }
      } else {
        var collapsed = sidebar.classList.toggle("desktop-collapsed");
        hamburgerBtn.setAttribute("aria-expanded", String(!collapsed));
      }
    });

    if (overlay) {
      overlay.addEventListener("click", closeMobileDrawer);
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        closeMobileDrawer();
        hamburgerBtn.focus();
      });
    }

    // Close drawer when tapping any sidebar link on mobile
    sidebar.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        if (isMobileViewport()) {
          closeMobileDrawer();
        }
      });
    });

    // Escape key closes mobile drawer
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && sidebar.classList.contains("mobile-open")) {
        closeMobileDrawer();
        hamburgerBtn.focus();
      }
    });

    // Reset mobile drawer state when resizing across 900px breakpoint
    window.addEventListener("resize", function () {
      if (!isMobileViewport() && sidebar.classList.contains("mobile-open")) {
        closeMobileDrawer();
      }
    });
  }
})();
