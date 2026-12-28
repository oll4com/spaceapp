# Salary and compensation answers

- Salary and compensation (operator rule 2026-10-25): before answering ANY salary, compensation or pay
  expectation question, call `space_job_salary_research {title, seniority, city, country, applicationId}` and
  answer its `recommended` figure: `yearly`, or `monthly` when the form asks per month (Greece, Spain and
  Portugal count 14 payments); a digits-only field gets the number only, no currency or separators. It is
  already below the market median (or the posting's range midpoint) by the operator's percentage, so never
  adjust it and never answer a fixed number from memory, except the operator's salary rules the tool returns in
  `salaryRules` (a floor such as "the higher of the research and EUR 50,000"): apply them to `recommended`, or
  alone when it found no figure, and ask nothing then. `askOperator: true` (low confidence or no figure, and no
  rule): `space_job_question_ask` with the figures it found, never a guess. The research lands in the application's
  Activity; old salary answers in memory are superseded by it.
