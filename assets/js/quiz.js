/**
 * quiz.js
 * Reusable MCQ quiz engine for Pretest and Posttest pages.
 * Renders questions from window.QUIZ_DATA, validates selections,
 * highlights right/wrong answers with explanations, shows final score,
 * and supports Retry.
 */

(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", function () {
    var container = document.getElementById("quiz-root");
    if (!container || !Array.isArray(window.QUIZ_DATA)) return;

    var questions = window.QUIZ_DATA;
    var submitted = false;

    function renderQuiz() {
      submitted = false;
      container.innerHTML = "";

      var form = document.createElement("form");
      form.className = "quiz-container";
      form.setAttribute("novalidate", "novalidate");

      questions.forEach(function (q, qIndex) {
        var card = document.createElement("fieldset");
        card.className = "quiz-question-card";
        card.id = "question-card-" + qIndex;

        var legend = document.createElement("legend");
        legend.className = "quiz-question-text";
        legend.textContent = (qIndex + 1) + ". " + q.question;
        card.appendChild(legend);

        var ul = document.createElement("ul");
        ul.className = "quiz-options";

        q.options.forEach(function (optText, optIndex) {
          var li = document.createElement("li");
          var label = document.createElement("label");
          label.className = "quiz-option-label";
          label.setAttribute("data-q", String(qIndex));
          label.setAttribute("data-opt", String(optIndex));

          var radio = document.createElement("input");
          radio.type = "radio";
          radio.name = "q-" + qIndex;
          radio.value = String(optIndex);

          var span = document.createElement("span");
          span.textContent = String.fromCharCode(97 + optIndex) + ") " + optText;

          label.appendChild(radio);
          label.appendChild(span);
          li.appendChild(label);
          ul.appendChild(li);
        });

        card.appendChild(ul);

        var expDiv = document.createElement("div");
        expDiv.className = "quiz-explanation";
        expDiv.id = "quiz-exp-" + qIndex;
        expDiv.hidden = true;
        card.appendChild(expDiv);

        form.appendChild(card);
      });

      var warningEl = document.createElement("div");
      warningEl.className = "quiz-warning";
      warningEl.id = "quiz-warning";
      warningEl.hidden = true;
      form.appendChild(warningEl);

      var actions = document.createElement("div");
      actions.className = "quiz-actions";

      var submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn btn-accent";
      submitBtn.id = "quiz-submit-btn";
      submitBtn.textContent = "Submit Answers";

      var retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn btn-outline";
      retryBtn.id = "quiz-retry-btn";
      retryBtn.textContent = "Retry Quiz";
      retryBtn.hidden = true;

      actions.appendChild(submitBtn);
      actions.appendChild(retryBtn);
      form.appendChild(actions);

      var scoreBanner = document.createElement("div");
      scoreBanner.className = "quiz-score-banner";
      scoreBanner.id = "quiz-score-banner";
      scoreBanner.hidden = true;
      form.appendChild(scoreBanner);

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (submitted) return;

        var selectedIndices = [];
        var unanswered = [];

        questions.forEach(function (_, qIndex) {
          var checked = form.querySelector('input[name="q-' + qIndex + '"]:checked');
          if (!checked) {
            unanswered.push(qIndex + 1);
            selectedIndices.push(-1);
          } else {
            selectedIndices.push(parseInt(checked.value, 10));
          }
        });

        if (unanswered.length > 0) {
          warningEl.textContent =
            "Please answer all questions before submitting (remaining: Q" +
            unanswered.join(", Q") +
            ").";
          warningEl.hidden = false;
          return;
        }

        warningEl.hidden = true;
        submitted = true;
        var score = 0;

        questions.forEach(function (q, qIndex) {
          var chosen = selectedIndices[qIndex];
          var isCorrect = chosen === q.correctIndex;
          if (isCorrect) score += 1;

          var labels = form.querySelectorAll('label[data-q="' + qIndex + '"]');
          labels.forEach(function (lbl) {
            var idx = parseInt(lbl.getAttribute("data-opt"), 10);
            var radio = lbl.querySelector("input");
            radio.disabled = true;

            if (idx === q.correctIndex) {
              lbl.classList.add("correct-option");
            } else if (idx === chosen && !isCorrect) {
              lbl.classList.add("wrong-option");
            }
          });

          var expEl = document.getElementById("quiz-exp-" + qIndex);
          expEl.className = "quiz-explanation " + (isCorrect ? "is-correct" : "is-wrong");
          expEl.innerHTML =
            "<strong>" + (isCorrect ? "Correct: " : "Incorrect: ") + "</strong>" + q.explanation;
          expEl.hidden = false;
        });

        var pct = Math.round((score / questions.length) * 100);
        scoreBanner.textContent =
          "Your Score: " + score + " / " + questions.length + " (" + pct + "%)";
        scoreBanner.hidden = false;
        submitBtn.disabled = true;
        retryBtn.hidden = false;
      });

      retryBtn.addEventListener("click", function () {
        renderQuiz();
      });

      container.appendChild(form);
    }

    renderQuiz();
  });
})();
