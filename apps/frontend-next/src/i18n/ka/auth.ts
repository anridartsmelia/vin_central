/**
 * Georgian for what the unified app added around the Lab screens: the sign-in page,
 * the 401 and 403 states, the account menu, Dealers and Admin entries, and the kit states
 * for a result being prepared, a busy system and an unreachable service
 * (docs/contracts/error-and-states.md section 4).
 *
 * Keys are the English sentences exactly as passed to t() / tp(), whitespace collapsed.
 * Every line is a draft a native speaker has not confirmed: marked `// [native]`
 * (docs/ka-terms-binding.md R12). Polite register throughout (R6); no case suffix after a
 * placeholder (R4: only after a number, as in "{n} წამში"); "bid" is never used here.
 */
export const AUTH: Record<string, string> = {
  // ---- the sign-in page
  'Sign in': 'შესვლა', // [native]
  'Signing in': 'შესვლა მიმდინარეობს', // [native]
  'Email': 'ელფოსტა', // [native]
  'The address your account was made with.': 'მისამართი, რომლითაც თქვენი ანგარიში შეიქმნა.', // [native]
  'Password': 'პაროლი', // [native]
  'It is not shown and not kept on this device.': 'ის არ ჩანს და ამ მოწყობილობაზე არ ინახება.', // [native]
  'Wrong email or password.': 'ელფოსტა ან პაროლი არასწორია.', // [native]
  'Enter your email and your password.': 'შეიყვანეთ ელფოსტა და პაროლი.', // [native]
  'Too many attempts. Try again in {n} s': 'ზედმეტად ბევრი მცდელობა. სცადეთ {n} წამში', // [native]
  'Your browser did not keep the sign-in. Allow cookies for this site, then try again.':
    'თქვენმა ბრაუზერმა შესვლა არ შეინახა. ამ საიტისთვის ქუქიების დაშვების შემდეგ სცადეთ თავიდან.', // [native]
  'Cannot sign in right now: the server is not reachable. Try again in a moment.':
    'ახლა შესვლა ვერ ხერხდება: სერვერი მიუწვდომელია. სცადეთ ცოტა ხანში.', // [native]
  'Your session has expired. Sign in again.': 'თქვენი სესია ამოიწურა. შედით ხელახლა.', // [native]
  'This account is no longer active.': 'ეს ანგარიში აღარ არის აქტიური.', // [native]
  'You have been signed out.': 'თქვენ გამოხვედით სისტემიდან.', // [native]
  'Checking your session': 'ვამოწმებთ თქვენს სესიას', // [native]

  // ---- 403: the role is too low
  'Not available for your role': 'თქვენი როლისთვის მიუწვდომელია', // [native]
  'This page is for {role} accounts. You are signed in as {yourRole}.':
    'ეს გვერდი განკუთვნილია ანგარიშებისთვის, რომელთა როლია: {role}. თქვენ შესული ხართ როლით: {yourRole}.', // [native]
  'Super administrator': 'სუპერადმინისტრატორი', // [native]
  'Administrator': 'ადმინისტრატორი', // [native]
  'Expert': 'ექსპერტი', // [native]
  'Administrator or higher': 'ადმინისტრატორი ან უფრო მაღალი', // [native]
  'Expert or higher': 'ექსპერტი ან უფრო მაღალი', // [native]

  // ---- the menu: Dealers and Admin, the account menu
  'Dealers': 'დილერები', // [native]
  'Admin': 'ადმინისტრირება', // [native]
  'This area is not built yet. It will appear here when it is ready.':
    'ეს განყოფილება ჯერ არ არის მზად. როცა მზად იქნება, აქ გამოჩნდება.', // [native]
  'Account': 'ანგარიში', // [native]
  'Sign out': 'გასვლა', // [native]
  'Could not sign out. Try again.': 'გასვლა ვერ მოხერხდა. სცადეთ თავიდან.', // [native]

  // ---- a result being prepared (202), JobPending
  'Preparing the price': 'ფასი მზადდება', // [native]
  'about {eta} s': 'დაახლოებით {eta} წმ', // [native]
  '{n} ahead of you': 'თქვენამდე რიგში არის: {n}', // [native]
  'The price models are warming up. This can take a few minutes after an update.':
    'ფასის მეთოდები ემზადება. განახლების შემდეგ ამას რამდენიმე წუთი შეიძლება დასჭირდეს.', // [native]
  'Latest data: {date}': 'ბოლო მონაცემები: {date}', // [native]
  'Still working. You can leave this page; the result will be ready when you come back.':
    'სამუშაო გრძელდება. შეგიძლიათ ამ გვერდიდან გახვიდეთ; შედეგი მზად იქნება, როცა დაბრუნდებით.', // [native]
  'Check again': 'ხელახლა შემოწმება', // [native]

  // ---- a request that failed, ApiProblem and FailState
  'Reference: {rid}': 'მითითება: {rid}', // [native]
  'The system is busy. Try again in a moment.': 'სისტემა დატვირთულია. სცადეთ ცოტა ხანში.', // [native]
  'The system is busy. Trying again in {n} s.': 'სისტემა დატვირთულია. ხელახლა ვცდით {n} წამში.', // [native]
  'Nothing is lost: this screen will fill in on its own.': 'არაფერი იკარგება: ეს ეკრანი თავისით შეივსება.', // [native]
  'The price service is not reachable right now. Pages that do not need it still work.':
    'ფასის სერვისი ამჟამად მიუწვდომელია. გვერდები, რომლებსაც ის არ სჭირდება, მუშაობს.', // [native]
  'This is not available for your role.': 'ეს თქვენი როლისთვის ხელმისაწვდომი არ არის.', // [native]
  'We could not find that.': 'ვერ მოვძებნეთ.', // [native]
  'Some of what was sent was not accepted.': 'გაგზავნილი მონაცემების ნაწილი მიღებული არ იქნა.', // [native]
  'Something went wrong on our side.': 'ჩვენს მხარეს რაღაც შეფერხდა.', // [native]
  'the price service is not reachable right now': 'ფასის სერვისი ამჟამად მიუწვდომელია', // [native]
  'the system is busy': 'სისტემა დატვირთულია', // [native]
  'this is not available for your role': 'ეს თქვენი როლისთვის ხელმისაწვდომი არ არის', // [native]
  'it was not found': 'ვერ მოიძებნა', // [native]
  'your session has ended': 'თქვენი სესია დასრულდა', // [native]
  'it is still being prepared': 'ის ჯერ მზადდება', // [native]

  // ---- toasts
  'Dismiss': 'დახურვა', // [native]

  // ---- DataTable
  'Nothing to show here.': 'აქ საჩვენებელი არაფერია.', // [native]
  'Sort by': 'დალაგება', // [native]
  'Choose what to order the rows by.': 'აირჩიეთ, რომლის მიხედვით დალაგდეს სტრიქონები.', // [native]
  'As listed': 'ისე, როგორც არის', // [native]
  'Ascending': 'ზრდადობით', // [native]
  'Descending': 'კლებადობით', // [native]
  'Sorted by {column}, ascending': 'დალაგებულია: {column}, ზრდადობით', // [native]
  'Sorted by {column}, descending': 'დალაგებულია: {column}, კლებადობით', // [native]

  // ---- Lightbox
  'Image viewer': 'სურათის დათვალიერება', // [native]
  'Zoom in': 'გაზრდა', // [native]
  'Zoom out': 'შემცირება', // [native]
  'Previous image': 'წინა სურათი', // [native]
  'Next image': 'შემდეგი სურათი', // [native]
  // '{i} of {n}' is already in ka/shared.ts
};
