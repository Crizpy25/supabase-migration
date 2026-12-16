
const bcrypt = require('bcrypt');
const readline = require('readline');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

rl.question('Enter your new admin password: ', async (password) => {
    try {
        const hash = await bcrypt.hash(password, 10);

        console.log('\nYour new bcrypt password hash:\n');
        console.log(hash);
    } catch (error) {
        console.error('Password hashing failed:', error.message);
    } finally {
        rl.close();
    }
});
