// ДЕМО-ДАННЫЕ. Это выдумка, чтобы было видно интерфейс.
// Настоящие данные придут из WSP через импорт (вкладка «Ещё»).
window.DEMO_DATA = {
  demo: true,
  updatedAt: null,
  student: { name: 'Студент', program: 'Информационные системы', course: 2, semester: 'Весна 2027' },
  // day: 1 = понедельник ... 7 = воскресенье
  schedule: [
    { day: 1, start: '09:00', end: '09:50', subject: 'Calculus II', type: 'Лекция', room: '362', teacher: 'Иванов А.' },
    { day: 1, start: '10:00', end: '10:50', subject: 'Calculus II', type: 'Практика', room: '271', teacher: 'Иванов А.' },
    { day: 1, start: '12:00', end: '12:50', subject: 'Object-Oriented Programming', type: 'Лекция', room: '418', teacher: 'Сериков Б.' },
    { day: 2, start: '09:00', end: '10:50', subject: 'Databases', type: 'Лаб', room: '505', teacher: 'Ким Д.' },
    { day: 2, start: '13:00', end: '13:50', subject: 'History of Kazakhstan', type: 'Лекция', room: '106', teacher: 'Ахметова Г.' },
    { day: 3, start: '11:00', end: '11:50', subject: 'Object-Oriented Programming', type: 'Практика', room: '418', teacher: 'Сериков Б.' },
    { day: 3, start: '14:00', end: '14:50', subject: 'English B2', type: 'Практика', room: '210', teacher: 'Smith J.' },
    { day: 4, start: '09:00', end: '09:50', subject: 'Databases', type: 'Лекция', room: '362', teacher: 'Ким Д.' },
    { day: 4, start: '10:00', end: '11:50', subject: 'Physics I', type: 'Лаб', room: '320', teacher: 'Петров В.' },
    { day: 5, start: '12:00', end: '12:50', subject: 'Physics I', type: 'Лекция', room: '362', teacher: 'Петров В.' },
    { day: 5, start: '15:00', end: '15:50', subject: 'English B2', type: 'Практика', room: '210', teacher: 'Smith J.' }
  ],
  // att1/att2 — аттестации (макс. 30), final — экзамен (макс. 40). null = ещё нет.
  courses: [
    { name: 'Calculus II', credits: 5, att1: 26, att2: 24, final: null, absences: 2, totalClasses: 30 },
    { name: 'Object-Oriented Programming', credits: 5, att1: 29, att2: 27, final: null, absences: 1, totalClasses: 30 },
    { name: 'Databases', credits: 5, att1: 21, att2: null, final: null, absences: 6, totalClasses: 30 },
    { name: 'History of Kazakhstan', credits: 5, att1: 18, att2: 20, final: null, absences: 8, totalClasses: 15 },
    { name: 'English B2', credits: 5, att1: 27, att2: 28, final: null, absences: 0, totalClasses: 30 },
    { name: 'Physics I', credits: 5, att1: 15, att2: 17, final: null, absences: 4, totalClasses: 30 }
  ]
};
