import { readConfig } from './config.mjs';
import { provisionCredential } from './remote-auth.mjs';
try {
  if(process.argv.length!==2)throw Error('Run without arguments, with the station host stopped.');
  const password=await provisionCredential(readConfig().dataDir);
  console.log('New administrator password (save securely; shown once):');
  console.log(password);
  console.log('Restart the host to apply the new credential and invalidate existing sessions.');
}catch(error){console.error('Credential provisioning failed:',error.message);process.exitCode=1;}
