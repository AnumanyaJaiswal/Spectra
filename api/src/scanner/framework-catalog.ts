export type Ecosystem = 'node' | 'jvm' | 'python' | 'ruby' | 'php' | 'rust' | 'go';

type Rule = {
  name: string;
  ecosystem: Ecosystem;
  dependency: RegExp;
  sourcePath: RegExp;
  signals: RegExp[];
};

const js = /\.[cm]?[jt]sx?$/;
const jvm = /\.(java|kt)$/;
const py = /\.py$/;
const ruby = /\.(rb|ru)$/;
const php = /\.php$/;

function rule(name: string, ecosystem: Ecosystem, dependency: RegExp,
  sourcePath: RegExp, ...signals: RegExp[]): Rule {
  return { name, ecosystem, dependency, sourcePath, signals };
}

export const rules = [
  rule('NestJS', 'node', /^@nestjs\/core$/, js, /(?:from\s*|require\(\s*)['"]@nestjs\/core['"]/, /\bNestFactory\s*\.\s*create(?:Microservice|ApplicationContext)?\s*\(/),
  rule('React', 'node', /^react$/, js, /(?:from\s*|require\(\s*)['"]react-dom\/client['"]/, /\b(?:createRoot|hydrateRoot)\s*\(/),
  rule('Express', 'node', /^express$/, js, /(?:from\s*|require\(\s*)['"]express['"]/, /\bexpress\s*\(/),
  rule('Next.js', 'node', /^next$/, /(?:^|\/)next\.config\.[cm]?[jt]s$/, /export\s+default|module\.exports/),
  rule('Angular', 'node', /^@angular\/core$/, js, /['"]@angular\/platform-browser(?:-dynamic)?['"]/, /\b(?:bootstrapApplication|bootstrapModule)\s*\(/),
  rule('Vue', 'node', /^vue$/, js, /['"]vue['"]/, /\bcreate(?:SSR)?App\s*\(/),
  rule('SvelteKit', 'node', /^@sveltejs\/kit$/, /(?:^|\/)svelte\.config\.[cm]?[jt]s$/, /@sveltejs\/adapter-|\bkit\s*:/),
  rule('Spring Boot', 'jvm', /^org\.springframework\.boot:spring-boot(?:$|-starter(?:-|$))/, jvm, /@SpringBootApplication\b|\bSpringApplication\.run\s*\(|\brunApplication</),
  rule('Quarkus', 'jvm', /^io\.quarkus:quarkus-/, jvm, /\bio\.quarkus\./),
  rule('Micronaut', 'jvm', /^io\.micronaut(?:\.[\w.-]+)?:micronaut-/, jvm, /\bio\.micronaut\./),
  rule('Django', 'python', /^django$/, py, /\bfrom django\./),
  rule('Flask', 'python', /^flask$/, py, /\b(?:from flask import|import flask\b)/, /\bFlask\s*\(/),
  rule('FastAPI', 'python', /^fastapi$/, py, /\b(?:from fastapi import|import fastapi\b)/, /\bFastAPI\s*\(/),
  rule('Rails', 'ruby', /^rails$/, ruby, /\bRails::Application\b/),
  rule('Sinatra', 'ruby', /^sinatra$/, ruby, /require\s*\(?\s*['"]sinatra(?:\/base)?['"]/),
  rule('Laravel', 'php', /^laravel\/framework$/, php, /Illuminate\\Foundation\\Application/),
  rule('Symfony', 'php', /^(?:symfony\/framework-bundle|symfony\/symfony)$/, php, /Symfony\\Component\\HttpKernel|Symfony\\Bundle\\FrameworkBundle/),
  rule('Axum', 'rust', /^axum$/, /\.rs$/, /\baxum::/),
  rule('Rocket', 'rust', /^rocket$/, /\.rs$/, /\brocket::/),
  rule('Gin', 'go', /^github\.com\/gin-gonic\/gin$/, /\.go$/, /"github\.com\/gin-gonic\/gin"/, /\bgin\.(?:Default|New)\s*\(/),
  rule('Echo', 'go', /^github\.com\/labstack\/echo(?:\/v\d+)?$/, /\.go$/, /"github\.com\/labstack\/echo(?:\/v\d+)?"/, /\becho\.New\s*\(/),
];