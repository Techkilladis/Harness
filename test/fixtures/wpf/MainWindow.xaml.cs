using System;
using System.Windows;

namespace HarnessFixture
{
    public partial class MainWindow : Window
    {
        private int _count;

        public MainWindow()
        {
            InitializeComponent();
        }

        private void OnIncrementClick(object sender, RoutedEventArgs e)
        {
            _count++;
            CounterText.Text = "Clicks: " + _count;
            Console.WriteLine("clicked:" + _count);
        }

        private void OnCrashClick(object sender, RoutedEventArgs e)
        {
            Console.Error.WriteLine("Fatal: simulated WPF fixture crash");
            Environment.Exit(1);
        }
    }
}
