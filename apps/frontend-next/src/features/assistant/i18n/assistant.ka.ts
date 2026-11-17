/** Georgian for features/assistant (merged by src/i18n/index.ts through import.meta.glob). Every entry is a DRAFT that
 *  a native reader has not confirmed: each line carries // [native] (docs/ka-terms-binding.md R12). The answers themselves are
 *  written by the engine in the language of the question; these are only the page's own words. */
export const KA: Record<string, string> = {
  // page and menu
  'Assistant': 'ასისტენტი', // [native]
  'Ask about cars, prices, the market, dealers and how to use VIN Central. Answers come only from data your role can open.':
    'ჰკითხეთ მანქანებზე, ფასებზე, ბაზარსა და დილერებზე, ან როგორ გამოიყენოთ VIN Central. პასუხები ეყრდნობა მხოლოდ იმ მონაცემებს, რომელთა ნახვაც თქვენს როლს შეუძლია.', // [native]
  'the assistant': 'ასისტენტი', // [native]
  'The assistant is not configured on this instance.': 'ასისტენტი ამ სერვერზე არ არის გამართული.', // [native]
  'Everything else in the app works as usual.': 'აპლიკაციის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'Your conversations': 'თქვენი საუბრები', // [native]
  'New conversation': 'ახალი საუბარი', // [native]
  'None yet.': 'ჯერ არცერთი.', // [native]
  'Untitled': 'უსათაურო', // [native]
  'Today: {used} of {cap} for you': 'დღეს: {used} / {cap} (თქვენი ლიმიტი)', // [native]
  'Platform today: {used} of {cap}': 'პლატფორმა დღეს: {used} / {cap}', // [native]
  'Conversation': 'საუბარი', // [native]
  'the conversation': 'საუბარი', // [native]
  'Ask a question to start.': 'დასაწყებად დასვით კითხვა.', // [native]
  'Your question': 'თქვენი კითხვა', // [native]
  'Enter sends; Shift+Enter starts a new line. English or Georgian.': 'Enter აგზავნის; Shift+Enter ახალ ხაზზე გადადის. ინგლისურად ან ქართულად.', // [native]
  'Stop': 'შეჩერება', // [native]
  'Send': 'გაგზავნა', // [native]
  'The assistant only reads what your role can open. It cannot buy reports or change anything. Questions, the data it read and its answers are recorded.':
    'ასისტენტი კითხულობს მხოლოდ იმას, რისი გახსნაც თქვენს როლს შეუძლია. მას არ შეუძლია ანგარიშების ყიდვა ან რაიმეს შეცვლა. კითხვები, მის მიერ წაკითხული მონაცემები და პასუხები ინახება.', // [native]
  'You': 'თქვენ', // [native]
  'What the assistant read': 'რა წაიკითხა ასისტენტმა', // [native]
  'Thinking…': 'ფიქრობს…', // [native]
  'Stopped.': 'შეჩერდა.', // [native]
  '{n} number(s) in this answer could not be matched to the data the assistant read: {list}. Check them before you rely on them.':
    'ამ პასუხში რიცხვები ({n}) ვერ დაემთხვა ასისტენტის მიერ წაკითხულ მონაცემებს: {list}. სანამ მათ დაეყრდნობით, გადაამოწმეთ.', // [native]
  'Cost of this answer: {usd}': 'ამ პასუხის ღირებულება: {usd}', // [native]
  'Your previous question is still being answered.': 'თქვენს წინა კითხვაზე პასუხი ჯერ კიდევ მზადდება.', // [native]
  'The question could not be sent. Try again.': 'კითხვის გაგზავნა ვერ მოხერხდა. სცადეთ თავიდან.', // [native]
  'Your session has ended. Sign in again.': 'თქვენი სესია დასრულდა. შედით ხელახლა.', // [native]

  // tool states and labels (the server sends the English label)
  'reading': 'კითხულობს', // [native]
  'read': 'წაკითხულია', // [native]
  'no data': 'მონაცემები არ არის', // [native]
  'not allowed': 'არ არის ნებადართული', // [native]
  'Find cars': 'მანქანების ძიება', // [native]
  'Car facts': 'მანქანის ფაქტები', // [native]
  'VIN report': 'VIN ანგარიში', // [native]
  'Price by description': 'ფასი აღწერით', // [native]
  'Market outlook': 'ბაზრის პროგნოზი', // [native]
  'Market signals': 'ბაზრის სიგნალები', // [native]
  'Market catalog': 'ბაზრის კატალოგი', // [native]
  'myauto.ge listings': 'განცხადებები (myauto.ge)', // [native]
  'Dealer matches': 'შესაფერისი დილერები', // [native]
  'Glossary': 'ლექსიკონი', // [native]
  'Users overview': 'მომხმარებლების მიმოხილვა', // [native]
  'Jobs overview': 'სამუშაოების მიმოხილვა', // [native]
  'Spend overview': 'ხარჯების მიმოხილვა', // [native]
  'Service health': 'სერვისის მდგომარეობა', // [native]

  // the platform's refusals (by code)
  'You have reached today\'s limit for the assistant. It starts again at midnight, Georgian time. Everything else in the app works as usual.':
    'თქვენ ამოწურეთ ასისტენტის დღევანდელი ლიმიტი. ის თავიდან ჩაირთვება შუაღამისას, საქართველოს დროით. აპლიკაციის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'The assistant has reached today\'s limit for the whole platform. It starts again at midnight, Georgian time. Everything else in the app works as usual.':
    'ასისტენტმა ამოწურა მთელი პლატფორმის დღევანდელი ლიმიტი. ის თავიდან ჩაირთვება შუაღამისას, საქართველოს დროით. აპლიკაციის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'Answering this would cost more than one question may. Try a narrower question.':
    'ამ კითხვაზე პასუხი ერთი კითხვისთვის დაშვებულ თანხაზე მეტი დაჯდებოდა. დასვით უფრო ვიწრო კითხვა.', // [native]
  'I cannot help with that request.': 'ამ თხოვნაში ვერ დაგეხმარებით.', // [native]
  'This conversation does not exist or is not yours.': 'ეს საუბარი არ არსებობს ან თქვენი არ არის.', // [native]
  'The answer was interrupted. Ask again.': 'პასუხი შეწყდა. იკითხეთ თავიდან.', // [native]
  'The assistant failed. Try again.': 'ასისტენტმა ვერ იმუშავა. სცადეთ თავიდან.', // [native]

  // why it is not configured (administrators)
  'The engine key has not been added on the server yet. Everything else in the app works as usual.':
    'ასისტენტის გასაღები სერვერზე ჯერ არ არის დამატებული. აპლიკაციის დანარჩენი ნაწილი ჩვეულებრივ მუშაობს.', // [native]
  'An administrator has switched the assistant off.': 'ადმინისტრატორმა ასისტენტი გამორთო.', // [native]
  'The assistant\'s knowledge failed its safety check and was not loaded. The server log says which file and line.':
    'ასისტენტის ცოდნის ფაილებმა უსაფრთხოების შემოწმება ვერ გაიარა და არ ჩაიტვირთა. სერვერის ჟურნალში ჩანს, რომელი ფაილი და ხაზი.', // [native]
  'A setting of the assistant is not valid. The server log says which one.': 'ასისტენტის ერთ-ერთი პარამეტრი არასწორია. სერვერის ჟურნალში ჩანს, რომელი.', // [native]
  'The assistant\'s tables are not set up on this instance yet.': 'ასისტენტის ცხრილები ამ სერვერზე ჯერ არ არის შექმნილი.', // [native]

  // example questions (sent as written, in the reader's language)
  'What does "time to sell" mean?': 'რას ნიშნავს „გაყიდვის ვადა“?', // [native]
  'How do I start a full VIN report, and how long is it kept?': 'როგორ დავიწყო სრული VIN ანგარიში და რამდენ ხანს ინახება ის?', // [native]
  'Which models are selling unusually more right now?': 'რომელი მოდელები იყიდება ახლა ჩვეულებრივზე მეტად?', // [native]
  'Which dealers are most likely to buy a Camry [XV50]?': 'რომელი დილერები იყიდიან ყველაზე დიდი ალბათობით ამ მოდელს: Camry [XV50]?', // [native]
  'How many users do we have, by role?': 'რამდენი მომხმარებელი გვყავს, როლების მიხედვით?', // [native]
  'How much has the assistant cost today?': 'რა დაჯდა დღეს ასისტენტი?', // [native]
};
