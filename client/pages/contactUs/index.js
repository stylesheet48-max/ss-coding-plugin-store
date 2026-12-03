import './style.scss';

export default async function ContactUs() {
  return (
    <section id='contact-us'>
      <h1>Contact Us</h1>
      <p className='subtitle'>Have a question, plugin moderation inquiry, or refund request? We are here to help.</p>

      <div className='contact-card'>
        <span className='icon email' />
        <div className='contact-info'>
          <h2>Email Support</h2>
          <a href='mailto:support@stylesheet.dev'>support@stylesheet.dev</a>
          <p>We typically respond within 3–5 business days.</p>
        </div>
      </div>

      <div className='contact-section'>
        <span className='section-label'>Resources</span>
        <h2>Quick Links</h2>
        <div class='social-links'>
          <a href='/plugins' class='social-link'>
            <span className='icon extension' />
            <span>Browse SS Coding Plugins</span>
          </a>
          <a href='/publish' class='social-link'>
            <span className='icon publish' />
            <span>Publish a Plugin</span>
          </a>
          <a href='/faqs' class='social-link'>
            <span className='icon info' />
            <span>Read Marketplace FAQs</span>
          </a>
          <a href='/about' class='social-link'>
            <span className='icon verified' />
            <span>About &amp; Open Source Attribution</span>
          </a>
        </div>
      </div>
    </section>
  );
}
