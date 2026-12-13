require('dotenv').config();
const app = require('./app');

// Порт из .env, по умолчанию 3000
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`SkillCheck запущен: http://localhost:${port}`));
